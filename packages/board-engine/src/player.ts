import gsap from "gsap";
import type {
  Action,
  BoardLayout,
  Lesson,
  LessonMeta,
  Step,
  StepTiming,
  StyleColor,
} from "@chalkai-physics/dsl";
import { estimateStepTiming } from "@chalkai-physics/dsl";
import { lerp } from "./math.js";
import { computeWorldTransform, RegionLayouter, regionToScreen, type WorldTransform } from "./layout.js";
import { FigureRegistry } from "./registry.js";
import {
  collectStrokeElements,
  SvgBoardRenderer,
  type RenderedObjectNodes,
  type RenderedWriteNodes,
} from "./renderer.js";
import {
  buildObjectDependencyMap,
  extractObjectSpecs,
  findOverlappingActiveObjects,
  hasDependencyPath,
  solveScene,
  solveSpecs,
  type SolvedScene,
} from "./scene.js";
import { ensureBoardFontsLoaded, getTheme, type ThemeName } from "./themes.js";
import { compileTimelinePlan, type ScheduledAction, type TimelinePlan } from "./timeline.js";

export interface BoardOptions {
  registry: FigureRegistry;
  theme?: ThemeName;
  showPenCursor?: boolean;
  interactive?: boolean;
}

export interface CheckpointEvent {
  stepId: string;
  question: string;
  choices?: string[];
  answer?: number;
  explain?: string;
}

export interface BoardEventMap {
  objectClick: { id: string; type?: string; stepId: string | null };
  timeUpdate: { timeSec: number; durationSec: number; stepId: string | null };
  checkpoint: CheckpointEvent;
  ended: void;
}

type Listener<T> = (payload: T) => void;

export interface BoardController {
  load(lesson: Lesson, timings?: StepTiming[]): TimelinePlan;
  initStream(params: { id: string; title?: string; meta: LessonMeta; board: BoardLayout }): void;
  appendStep(step: Step, timing: StepTiming): TimelinePlan;
  appendSteps(items: Array<{ step: Step; timing: StepTiming }>): TimelinePlan;
  setTheme(theme: ThemeName): void;
  play(): void;
  pause(): void;
  seek(timeSec: number): void;
  seekToStep(stepId: string): void;
  setRate(rate: number): void;
  attachClock(clockFn: (() => number) | null): void;
  playQaSteps(steps: Step[], timings?: StepTiming[]): void;
  clearQaLayer(): void;
  ensureFontsLoaded(): Promise<void>;
  snapshot(): string;
  getState(): {
    playing: boolean;
    timeSec: number;
    durationSec: number;
    rate: number;
    theme: ThemeName;
    currentStepId: string | null;
  };
  on<K extends keyof BoardEventMap>(event: K, fn: Listener<BoardEventMap[K]>): () => void;
  destroy(): void;
}

export function createBoard(container: HTMLElement, options: BoardOptions): BoardController {
  const registry = options.registry;
  let themeName: ThemeName = options.theme ?? "whiteboard";
  const renderer = new SvgBoardRenderer(container, getTheme(themeName), {
    interactive: options.interactive,
  });

  let currentLesson: Lesson | null = null;
  let currentTimings: StepTiming[] | undefined;
  let currentPlan: TimelinePlan | null = null;
  let solvedScene: SolvedScene | null = null;
  let worldTransform: WorldTransform | null = null;
  let renderedObjects = new Map<string, RenderedObjectNodes>();
  let renderedWrites = new Map<string, RenderedWriteNodes>();

  let masterTl: gsap.core.Timeline | null = null;
  let qaTl: gsap.core.Timeline | null = null;
  let qaModifiedFocus = false;
  let clockFn: (() => number) | null = null;
  let rafId: number | null = null;
  let playing = false;
  let rate = 1;
  let firedCheckpoints = new Set<string>();
  let suppressCheckpoints = false;
  let currentStepId: string | null = null;

  const listeners = new Map<keyof BoardEventMap, Set<Listener<unknown>>>();

  function emit<K extends keyof BoardEventMap>(event: K, payload: BoardEventMap[K]): void {
    const set = listeners.get(event);
    if (!set) return;
    set.forEach((fn) => (fn as Listener<BoardEventMap[K]>)(payload));
  }

  function findStepAt(timeSec: number): string | null {
    if (!currentPlan) return null;
    for (const [id, info] of Object.entries(currentPlan.stepOffsetsSec)) {
      if (timeSec >= info.startSec && timeSec < info.endSec) return id;
    }
    const last = currentLesson?.steps[currentLesson.steps.length - 1];
    if (last && timeSec >= (currentPlan.totalDurationSec - 0.05)) return last.id;
    return currentLesson?.steps[0]?.id ?? null;
  }

  function animateStrokeGroup(
    tl: gsap.core.Timeline,
    group: SVGElement,
    startSec: number,
    durationSec: number
  ): void {
    const strokes = collectStrokeElements(group);
    const fills = group.querySelectorAll('[data-fill-only="true"]');
    const texts = group.querySelectorAll("text, svg");
    const targetOpacityAttr = group.getAttribute("opacity");
    const targetOpacity =
      targetOpacityAttr !== null && Number.isFinite(Number(targetOpacityAttr))
        ? Number(targetOpacityAttr)
        : 1;
    // Ensure elements stay cleanly hidden at t = 0 (before playback advances past 0)
    const revealAt = Math.max(0.001, startSec);

    if (strokes.length === 0 && texts.length > 0) {
      gsap.set(group, { autoAlpha: 0, y: 6 });
      tl.fromTo(
        group,
        { autoAlpha: 0, y: 6 },
        {
          autoAlpha: targetOpacity,
          y: 0,
          duration: Math.max(0.25, durationSec),
          ease: "power2.out",
          immediateRender: false,
        },
        startSec
      );
      return;
    }

    gsap.set(group, { autoAlpha: 0 });
    tl.set(group, { autoAlpha: targetOpacity }, revealAt);

    if (strokes.length > 0) {
      const lengths = strokes.map((el) => {
        try {
          return Math.max(1, el.getTotalLength());
        } catch {
          return 100;
        }
      });
      const totalLen = lengths.reduce((a, b) => a + b, 0);

      let cursor = startSec;
      strokes.forEach((el, idx) => {
        const l = lengths[idx];
        const origDash = el.getAttribute("stroke-dasharray");
        const segDur = Math.max(0.08, (durationSec * l) / Math.max(1, totalLen));
        if (origDash) {
          // Dashed lines fade in cleanly without clobbering dash pattern
          gsap.set(el, { opacity: 0 });
          tl.fromTo(
            el,
            { opacity: 0 },
            { opacity: 1, duration: segDur, ease: "power1.out", immediateRender: false },
            cursor
          );
        } else {
          gsap.set(el, { strokeDasharray: l, strokeDashoffset: l });
          tl.fromTo(
            el,
            { strokeDasharray: l, strokeDashoffset: l },
            { strokeDashoffset: 0, duration: segDur, ease: "power1.inOut", immediateRender: false },
            cursor
          );
        }
        cursor += segDur * 0.85;
      });
    }

    if (fills.length > 0) {
      gsap.set(fills, { opacity: 0 });
      tl.fromTo(
        fills,
        { opacity: 0 },
        {
          opacity: 1,
          duration: Math.min(0.35, durationSec * 0.6),
          ease: "power1.out",
          immediateRender: false,
        },
        startSec + durationSec * 0.45
      );
    }
  }

  function getTargetBBox(targetRef: string) {
    const [rootId, partName] = targetRef.split(".");
    const objNode = renderedObjects.get(rootId);
    if (objNode) {
      if (partName) {
        const partG = objNode.partNodes.get(partName);
        if (partG && typeof partG.getBBox === "function") {
          try {
            const b = partG.getBBox();
            if (b.width > 0 || b.height > 0) {
              return { minX: b.x, minY: b.y, maxX: b.x + b.width, maxY: b.y + b.height };
            }
          } catch {
            // fallback to whole object bbox
          }
        }
      }
      return objNode.screenBBox;
    }
    const writeNode = renderedWrites.get(rootId);
    if (writeNode) return writeNode.screenBBox;
    return null;
  }

  function getTargetFocusNode(targetRef: string): SVGElement | null {
    const [rootId, partName] = targetRef.split(".");
    const objNode = renderedObjects.get(rootId);
    if (objNode) {
      if (partName) {
        return objNode.partNodes.get(partName) ?? objNode.focusWrap;
      }
      return objNode.focusWrap;
    }
    const writeNode = renderedWrites.get(rootId);
    if (writeNode) return writeNode.focusWrap;
    return null;
  }

  function getTargetIndicateSource(targetRef: string): SVGElement | null {
    const [rootId, partName] = targetRef.split(".");
    const objNode = renderedObjects.get(rootId);
    if (!objNode) return null;
    return partName ? (objNode.partNodes.get(partName) ?? objNode.focusWrap) : objNode.focusWrap;
  }

  function wrapEffectForFocus(
    effectEl: SVGElement,
    layer: SVGGElement
  ): { dimWrap: SVGGElement; inner: SVGElement } {
    const dimWrap = document.createElementNS("http://www.w3.org/2000/svg", "g");
    dimWrap.setAttribute("class", "pt-effect-focus-wrap");
    if (effectEl.parentNode === layer) {
      layer.insertBefore(dimWrap, effectEl);
      dimWrap.appendChild(effectEl);
    } else {
      dimWrap.appendChild(effectEl);
      layer.appendChild(dimWrap);
    }
    gsap.set(dimWrap, { opacity: 1 });
    return { dimWrap, inner: effectEl };
  }

  function animateIndicateOnTimeline(
    tl: gsap.core.Timeline,
    targetRef: string,
    color: StyleColor | undefined,
    startSec: number,
    durationSec: number,
    layer: SVGGElement
  ): void {
    const box = getTargetBBox(targetRef);
    if (!box) return;
    const targetNode = getTargetFocusNode(targetRef);
    const sourceEl = getTargetIndicateSource(targetRef);
    const glowG = renderer.renderIndicateEffect(box, sourceEl, color, layer);
    const dur = Math.max(0.7, durationSec);
    const rise = Math.max(0.18, dur * 0.28);
    const fall = Math.max(0.35, dur - rise);

    gsap.set(glowG, { opacity: 0 });
    tl.to(
      glowG,
      { opacity: 0.92, duration: rise, ease: "power2.out", immediateRender: false },
      startSec
    );
    tl.to(
      glowG,
      { opacity: 0, duration: fall, ease: "power2.inOut", immediateRender: false },
      startSec + rise
    );

    if (targetNode) {
      const w = box.maxX - box.minX;
      const h = box.maxY - box.minY;
      const pulseScale = w > 340 || h > 240 ? 1.03 : 1.06;
      const cx = (box.minX + box.maxX) / 2;
      const cy = (box.minY + box.maxY) / 2;
      const origin = `${cx.toFixed(1)} ${cy.toFixed(1)}`;
      tl.to(
        targetNode,
        {
          scale: pulseScale,
          svgOrigin: origin,
          duration: rise,
          ease: "power2.out",
          immediateRender: false,
        },
        startSec
      );
      tl.to(
        targetNode,
        {
          scale: 1,
          svgOrigin: origin,
          duration: fall,
          ease: "power2.inOut",
          immediateRender: false,
        },
        startSec + rise
      );
    }
  }

  function buildMasterTimeline(lesson: Lesson, plan: TimelinePlan): void {
    if (masterTl) {
      masterTl.kill();
      masterTl = null;
    }
    renderer.setTheme(getTheme(themeName));
    renderer.clearAll();
    renderer.renderBackground(lesson.board);

    solvedScene = solveScene(lesson, registry);
    const figRect = regionToScreen(lesson.board.regions.figure);
    worldTransform = computeWorldTransform(solvedScene.worldBBox, figRect, lesson.board.figureWorld);

    const onClick = (id: string) => {
      const obj = solvedScene?.objects.get(id);
      emit("objectClick", { id, type: obj?.type, stepId: currentStepId });
    };

    renderedObjects = renderer.renderObjects(
      solvedScene.objects,
      solvedScene.order,
      worldTransform,
      renderer.figureWorldLayer,
      onClick
    );

    // Pre-layout all write actions so pages and boxes are deterministic
    const layouter = new RegionLayouter(lesson.board);
    renderedWrites = new Map();

    // Also add title if lesson.title or meta.title exists and no explicit title write exists
    const hasTitleWrite = lesson.steps.some((s) =>
      s.actions.some((a) => a.op === "write" && a.region === "title")
    );
    const lessonTitle = lesson.title ?? lesson.meta.title;
    if (lessonTitle && !hasTitleWrite) {
      const titleItem = layouter.placeWrite({
        id: "__lesson_title",
        region: "title",
        text: lessonTitle,
        align: "left",
      });
      const node = renderer.renderWriteItem(titleItem, "ink", renderer.derivationLayer);
      node.clipRect.setAttribute("width", String(node.targetWidth));
    }

    for (const item of plan.items) {
      const a = item.action;
      if (a.op === "clearRegion") {
        layouter.clearRegion(a.region);
      } else if (a.op === "write") {
        const laid = layouter.placeWrite({
          id: a.id,
          region: a.region,
          latex: a.latex,
          text: a.text,
          align: a.align,
          scale: a.scale,
        });
        const node = renderer.renderWriteItem(laid, a.color, renderer.derivationLayer, onClick);
        renderedWrites.set(a.id, node);
      }
    }

    // Warm up every unicode-range webfont chunk needed by this lesson immediately
    void ensureBoardFontsLoaded(themeName, renderer.collectRenderedText());

    const tl = gsap.timeline({
      paused: true,
      onUpdate: () => {
        const t = tl.time();
        currentStepId = findStepAt(t);
        emit("timeUpdate", {
          timeSec: t,
          durationSec: plan.totalDurationSec,
          stepId: currentStepId,
        });
      },
      onComplete: () => {
        playing = false;
        emit("ended", undefined);
      },
    });

    // Ensure timeline spans full lesson duration even if last action ends earlier
    tl.to({}, { duration: plan.totalDurationSec }, 0);

    // Hide all figure objects and scheduled writes immediately in DOM (visibility: hidden
    // via autoAlpha so hidden/future items never intercept pointer events)
    renderedObjects.forEach((node) => {
      gsap.set(node.root, { autoAlpha: 0 });
      gsap.set(node.focusWrap, { opacity: 1 });
    });
    renderedWrites.forEach((node) => {
      gsap.set(node.root, { autoAlpha: 0 });
      gsap.set(node.focusWrap, { opacity: 1 });
    });

    // Track current active page per region to auto-fade older page on pagination
    const regionPageNodes = new Map<string, Map<number, SVGGElement[]>>();
    const regionPageWriteIds = new Map<string, Map<number, string[]>>();
    renderedWrites.forEach((w) => {
      let byPage = regionPageNodes.get(w.region);
      if (!byPage) {
        byPage = new Map();
        regionPageNodes.set(w.region, byPage);
      }
      const arr = byPage.get(w.page) ?? [];
      arr.push(w.root);
      byPage.set(w.page, arr);

      let idsByPage = regionPageWriteIds.get(w.region);
      if (!idsByPage) {
        idsByPage = new Map();
        regionPageWriteIds.set(w.region, idsByPage);
      }
      const idArr = idsByPage.get(w.page) ?? [];
      idArr.push(w.id);
      idsByPage.set(w.page, idArr);
    });

    interface AttachedEffect {
      dimWrap: SVGGElement;
      inner: SVGElement;
    }
    interface FocusEventSpec {
      stepId: string;
      stepIndex: number;
      startSec: number;
      durationSec: number;
      targets: string[];
      dimOpacity: number;
      color?: StyleColor;
    }

    const revealedObjects = new Set<string>();
    const activeFigureSteps = new Map<string, number>();
    const objectDeps = buildObjectDependencyMap(lesson.steps);
    const revealedWritesByRegion = new Map<string, SVGGElement[]>();
    const revealedWriteIdsByRegion = new Map<string, string[]>();
    const activePageByRegion = new Map<string, number>();
    const effectsByTarget = new Map<string, AttachedEffect[]>();
    const seenEmphasizeKeys = new Set<string>();
    const seenStepHighlights = new Set<string>();
    const stepReveals = new Map<string, Array<{ rootId: string; startSec: number }>>();
    const focusEvents: FocusEventSpec[] = [];

    const recordStepReveal = (stepId: string, rootId: string, startSec: number) => {
      const arr = stepReveals.get(stepId) ?? [];
      arr.push({ rootId, startSec });
      stepReveals.set(stepId, arr);
    };

    const registerTargetEffect = (rootId: string, effectEl: SVGElement, layer: SVGGElement) => {
      const wrapped = wrapEffectForFocus(effectEl, layer);
      const list = effectsByTarget.get(rootId) ?? [];
      list.push(wrapped);
      effectsByTarget.set(rootId, list);
      return wrapped;
    };

    const fadeTargetEffects = (rootIds: string[], atSec: number, durSec: number) => {
      const innerEls: SVGElement[] = [];
      for (const rid of rootIds) {
        const list = effectsByTarget.get(rid);
        if (list) {
          for (const eff of list) innerEls.push(eff.inner);
        }
      }
      if (innerEls.length > 0) {
        tl.to(innerEls, { autoAlpha: 0, duration: durSec, immediateRender: false }, atSec);
      }
    };

    const fadeOutFigureIds = (ids: string[], atSec: number, durSec: number) => {
      if (ids.length === 0) return;
      const toFade = new Set<string>(ids);
      // Also fade active dependents anchored to any faded figure object
      for (const activeId of activeFigureSteps.keys()) {
        for (const baseId of ids) {
          if (activeId !== baseId && hasDependencyPath(activeId, baseId, objectDeps)) {
            toFade.add(activeId);
          }
        }
      }
      const roots: SVGGElement[] = [];
      const fadedIds: string[] = [];
      for (const id of toFade) {
        if (!activeFigureSteps.has(id)) continue;
        activeFigureSteps.delete(id);
        fadedIds.push(id);
        const node = renderedObjects.get(id);
        if (node) roots.push(node.root);
      }
      if (roots.length > 0) {
        tl.to(roots, { autoAlpha: 0, duration: durSec, immediateRender: false }, atSec);
      }
      if (fadedIds.length > 0) {
        fadeTargetEffects(fadedIds, atSec, durSec);
      }
    };

    const autoFadeOverlappingFigures = (newId: string, newStepIndex: number, startSec: number) => {
      if (!solvedScene) return;
      const newObj = solvedScene.objects.get(newId);
      if (!newObj) return;
      const activeList = Array.from(activeFigureSteps.entries())
        .map(([id, stepIndex]) => ({ obj: solvedScene!.objects.get(id)!, stepIndex }))
        .filter((x) => Boolean(x.obj));
      const conflicts = findOverlappingActiveObjects({
        newObj,
        newStepIndex,
        activeObjects: activeList,
        deps: objectDeps,
      });
      if (conflicts.length > 0) {
        fadeOutFigureIds(
          conflicts.map((c) => c.existingId),
          Math.max(0, startSec - 0.12),
          0.22
        );
      }
    };

    for (const scheduled of plan.items) {
      bindAction(tl, scheduled, lesson, plan, {
        revealedObjects,
        activeFigureSteps,
        revealedWritesByRegion,
        revealedWriteIdsByRegion,
        activePageByRegion,
        regionPageNodes,
        regionPageWriteIds,
        seenEmphasizeKeys,
        seenStepHighlights,
        recordStepReveal,
        registerTargetEffect,
        fadeTargetEffects,
        fadeOutFigureIds,
        autoFadeOverlappingFigures,
        pushFocusEvent: (ev) => focusEvents.push(ev),
      });
    }

    // Pass 2: schedule mutually exclusive `focus` spotlight transitions
    if (focusEvents.length > 0) {
      const dimmablesByRoot = new Map<string, SVGElement[]>();
      const addDimmable = (rootId: string, el: SVGElement) => {
        const list = dimmablesByRoot.get(rootId) ?? [];
        list.push(el);
        dimmablesByRoot.set(rootId, list);
      };

      renderedObjects.forEach((node, id) => addDimmable(id, node.focusWrap));
      renderedWrites.forEach((node, id) => {
        if (node.region !== "title") addDimmable(id, node.focusWrap);
      });
      effectsByTarget.forEach((list, rootId) => {
        for (const eff of list) addDimmable(rootId, eff.dimWrap);
      });

      const allDimmables: SVGElement[] = [];
      dimmablesByRoot.forEach((els) => allDimmables.push(...els));

      focusEvents.sort((a, b) => a.startSec - b.startSec);

      for (let i = 0; i < focusEvents.length; i++) {
        const ev = focusEvents[i];
        const nextEv = focusEvents[i + 1];
        const stepEndSec = plan.stepOffsetsSec[ev.stepId]?.endSec ?? plan.totalDurationSec;
        const isLastStep = ev.stepIndex === lesson.steps.length - 1;

        let clearAt: number;
        let handsOffDirectly = false;

        if (nextEv && nextEv.stepId === ev.stepId) {
          clearAt = nextEv.startSec;
          handsOffDirectly = true;
        } else if (
          nextEv &&
          nextEv.stepIndex === ev.stepIndex + 1 &&
          nextEv.startSec - stepEndSec <= 0.25
        ) {
          clearAt = nextEv.startSec;
          handsOffDirectly = true;
        } else if (isLastStep) {
          clearAt = Math.max(ev.startSec + Math.max(0.8, ev.durationSec + 0.35), stepEndSec - 0.3);
          handsOffDirectly = false;
        } else {
          clearAt = stepEndSec;
          handsOffDirectly = false;
        }

        clearAt = Math.max(ev.startSec + 0.1, Math.min(clearAt, plan.totalDurationSec));
        const inDur = Math.max(0.2, ev.durationSec);

        if (ev.targets.length === 0) {
          if (allDimmables.length > 0) {
            tl.to(
              allDimmables,
              { opacity: 1, duration: inDur, ease: "power2.out", immediateRender: false },
              ev.startSec
            );
          }
          continue;
        }

        const brightRoots = new Set<string>(ev.targets.map((t) => t.split(".")[0]));
        // Elements created/written later inside the same step stay bright when they appear
        for (const rev of stepReveals.get(ev.stepId) ?? []) {
          if (rev.startSec >= ev.startSec - 0.02 && rev.startSec < clearAt) {
            brightRoots.add(rev.rootId);
          }
        }

        const brightEls: SVGElement[] = [];
        const dimEls: SVGElement[] = [];
        dimmablesByRoot.forEach((els, rootId) => {
          if (brightRoots.has(rootId)) brightEls.push(...els);
          else dimEls.push(...els);
        });

        if (brightEls.length > 0) {
          tl.to(
            brightEls,
            { opacity: 1, duration: inDur, ease: "power2.out", immediateRender: false },
            ev.startSec
          );
        }
        if (dimEls.length > 0) {
          tl.to(
            dimEls,
            { opacity: ev.dimOpacity, duration: inDur, ease: "power2.out", immediateRender: false },
            ev.startSec
          );
        }

        const seenHaloTargets = new Set<string>();
        for (const targetRef of ev.targets) {
          if (seenHaloTargets.has(targetRef)) continue;
          seenHaloTargets.add(targetRef);
          const box = getTargetBBox(targetRef);
          if (!box) continue;
          const halo = renderer.renderFocusHalo(box, ev.color, renderer.underlayLayer);
          gsap.set(halo, { opacity: 0 });
          tl.to(
            halo,
            { opacity: 1, duration: inDur, ease: "power2.out", immediateRender: false },
            ev.startSec
          );
          tl.to(
            halo,
            { opacity: 0, duration: 0.25, ease: "power2.inOut", immediateRender: false },
            clearAt
          );
        }

        if (!handsOffDirectly && allDimmables.length > 0) {
          tl.to(
            allDimmables,
            { opacity: 1, duration: 0.28, ease: "power2.out", immediateRender: false },
            clearAt
          );
        }
      }
    }

    tl.timeScale(rate);
    masterTl = tl;
    firedCheckpoints = new Set();
    currentStepId = lesson.steps[0]?.id ?? null;
    emit("timeUpdate", {
      timeSec: 0,
      durationSec: plan.totalDurationSec,
      stepId: currentStepId,
    });
  }

  interface BindActionContext {
    revealedObjects: Set<string>;
    activeFigureSteps: Map<string, number>;
    revealedWritesByRegion: Map<string, SVGGElement[]>;
    revealedWriteIdsByRegion: Map<string, string[]>;
    activePageByRegion: Map<string, number>;
    regionPageNodes: Map<string, Map<number, SVGGElement[]>>;
    regionPageWriteIds: Map<string, Map<number, string[]>>;
    seenEmphasizeKeys: Set<string>;
    seenStepHighlights: Set<string>;
    recordStepReveal: (stepId: string, rootId: string, startSec: number) => void;
    registerTargetEffect: (rootId: string, effectEl: SVGElement, layer: SVGGElement) => void;
    fadeTargetEffects: (rootIds: string[], atSec: number, durSec: number) => void;
    fadeOutFigureIds: (ids: string[], atSec: number, durSec: number) => void;
    autoFadeOverlappingFigures: (newId: string, newStepIndex: number, startSec: number) => void;
    pushFocusEvent: (ev: {
      stepId: string;
      stepIndex: number;
      startSec: number;
      durationSec: number;
      targets: string[];
      dimOpacity: number;
      color?: StyleColor;
    }) => void;
  }

  function bindAction(
    tl: gsap.core.Timeline,
    scheduled: ScheduledAction,
    lesson: Lesson,
    plan: TimelinePlan,
    ctx: BindActionContext
  ): void {
    const { action, startSec, durationSec, stepId, stepIndex } = scheduled;

    if (action.op === "create") {
      if (action.hidden) return;
      const objNode = renderedObjects.get(action.id);
      if (!objNode) return;
      if (!ctx.activeFigureSteps.has(action.id)) {
        ctx.autoFadeOverlappingFigures(action.id, stepIndex, startSec);
        ctx.activeFigureSteps.set(action.id, stepIndex);
      }
      ctx.revealedObjects.add(action.id);
      ctx.recordStepReveal(stepId, action.id, startSec);
      tl.set(objNode.root, { autoAlpha: 1 }, Math.max(0.001, startSec));
      const parts = Array.from(objNode.partNodes.values());
      const eachDur = Math.max(0.15, durationSec / Math.max(1, parts.length));
      parts.forEach((pNode, idx) => {
        animateStrokeGroup(tl, pNode, startSec + idx * eachDur * 0.72, eachDur);
      });
    } else if (action.op === "draw") {
      const [rootId] = action.target.split(".");
      const objNode = renderedObjects.get(rootId);
      if (!objNode) return;
      if (!ctx.activeFigureSteps.has(rootId)) {
        ctx.autoFadeOverlappingFigures(rootId, stepIndex, startSec);
        ctx.activeFigureSteps.set(rootId, stepIndex);
      }
      ctx.recordStepReveal(stepId, rootId, startSec);
      tl.set(objNode.root, { autoAlpha: 1 }, Math.max(0.001, startSec));
      const partList = action.parts
        ? action.parts
            .map((p) => objNode.partNodes.get(p))
            .filter((n): n is SVGGElement => Boolean(n))
        : Array.from(objNode.partNodes.values());

      if (!ctx.revealedObjects.has(rootId) && action.parts) {
        // Hide non-drawn parts until drawn later
        objNode.partNodes.forEach((pNode, pName) => {
          if (!action.parts!.includes(pName)) {
            gsap.set(pNode, { autoAlpha: 0 });
          }
        });
      }
      ctx.revealedObjects.add(rootId);

      const eachDur = Math.max(0.15, durationSec / Math.max(1, partList.length));
      partList.forEach((pNode, idx) => {
        animateStrokeGroup(tl, pNode, startSec + idx * eachDur * 0.72, eachDur);
      });
    } else if (action.op === "write") {
      const node = renderedWrites.get(action.id);
      if (!node) return;
      ctx.recordStepReveal(stepId, action.id, startSec);
      const prevPage = ctx.activePageByRegion.get(node.region) ?? 0;
      if (node.page > prevPage) {
        const oldNodes = ctx.regionPageNodes.get(node.region)?.get(prevPage) ?? [];
        const oldIds = ctx.regionPageWriteIds.get(node.region)?.get(prevPage) ?? [];
        const fadeAt = Math.max(0, startSec - 0.15);
        if (oldNodes.length > 0) {
          tl.to(oldNodes, { autoAlpha: 0, duration: 0.25 }, fadeAt);
        }
        if (oldIds.length > 0) {
          ctx.fadeTargetEffects(oldIds, fadeAt, 0.25);
        }
        ctx.activePageByRegion.set(node.region, node.page);
      }
      const list = ctx.revealedWritesByRegion.get(node.region) ?? [];
      list.push(node.root);
      ctx.revealedWritesByRegion.set(node.region, list);
      const idList = ctx.revealedWriteIdsByRegion.get(node.region) ?? [];
      idList.push(action.id);
      ctx.revealedWriteIdsByRegion.set(node.region, idList);

      tl.set(node.root, { autoAlpha: 1 }, Math.max(0.001, startSec));
      tl.to(
        node.clipRect,
        {
          attr: { width: node.targetWidth },
          duration: Math.max(0.25, durationSec),
          ease: "power1.out",
        },
        startSec
      );
    } else if (action.op === "focus") {
      ctx.pushFocusEvent({
        stepId,
        stepIndex,
        startSec,
        durationSec,
        targets: action.targets,
        dimOpacity: action.dimOpacity ?? 0.3,
        color: action.color,
      });
    } else if (action.op === "indicate") {
      animateIndicateOnTimeline(
        tl,
        action.target,
        action.color,
        startSec,
        durationSec,
        renderer.effectsLayer
      );
    } else if (action.op === "emphasize") {
      const dedupeKey = `${action.target}::${action.style}`;
      if (ctx.seenEmphasizeKeys.has(dedupeKey)) return;
      const box = getTargetBBox(action.target);
      if (!box) return;
      ctx.seenEmphasizeKeys.add(dedupeKey);
      const [rootId] = action.target.split(".");
      const g = renderer.renderEmphasizeEffect(
        box,
        action.style,
        action.color,
        renderer.effectsLayer
      );
      ctx.registerTargetEffect(rootId, g, renderer.effectsLayer);
      animateStrokeGroup(tl, g, startSec, Math.max(0.35, durationSec));
    } else if (action.op === "highlight") {
      const dedupeKey = `${stepId}::${action.target}`;
      if (ctx.seenStepHighlights.has(dedupeKey)) return;
      const box = getTargetBBox(action.target);
      if (!box) return;
      ctx.seenStepHighlights.add(dedupeKey);

      const rect = renderer.renderHighlightEffect(box, action.color, renderer.underlayLayer);
      const mode = rect.getAttribute("data-highlight-mode");
      const inDur = Math.max(0.25, durationSec);
      const stepEndSec = plan.stepOffsetsSec[stepId]?.endSec ?? plan.totalDurationSec;
      const isLastStep = stepIndex === lesson.steps.length - 1;
      const fadeOutAt = isLastStep
        ? Math.min(plan.totalDurationSec, Math.max(startSec + inDur + 0.5, stepEndSec - 0.3))
        : Math.max(startSec + inDur + 0.1, stepEndSec);

      if (mode === "outline") {
        gsap.set(rect, { opacity: 0 });
        tl.to(
          rect,
          { opacity: 0.85, duration: inDur, ease: "power2.out", immediateRender: false },
          startSec
        );
      } else {
        const targetW = Number(rect.getAttribute("data-target-width") ?? 60);
        const targetOpacity = Number(rect.getAttribute("data-target-opacity") ?? 0.65);
        gsap.set(rect, { opacity: 0 });
        tl.to(
          rect,
          {
            attr: { width: targetW },
            opacity: targetOpacity,
            duration: inDur,
            ease: "power2.out",
            immediateRender: false,
          },
          startSec
        );
      }
      tl.to(
        rect,
        { opacity: 0, duration: 0.28, ease: "power2.inOut", immediateRender: false },
        fadeOutAt
      );
    } else if (action.op === "circle") {
      const box = getTargetBBox(action.target);
      if (!box) return;
      const [rootId] = action.target.split(".");
      const g = renderer.renderCircleEffect(box, action.color);
      ctx.registerTargetEffect(rootId, g, renderer.effectsLayer);
      animateStrokeGroup(tl, g, startSec, Math.max(0.3, durationSec));
    } else if (action.op === "underline") {
      const box = getTargetBBox(action.target);
      if (!box) return;
      const [rootId] = action.target.split(".");
      const g = renderer.renderUnderlineEffect(box, action.color);
      ctx.registerTargetEffect(rootId, g, renderer.effectsLayer);
      animateStrokeGroup(tl, g, startSec, Math.max(0.3, durationSec));
    } else if (action.op === "annotate") {
      const box = getTargetBBox(action.target);
      if (!box) return;
      const [rootId] = action.target.split(".");
      const g = renderer.renderAnnotateCallout(
        box,
        action.text,
        action.latex,
        action.side ?? "auto",
        action.color
      );
      ctx.registerTargetEffect(rootId, g, renderer.effectsLayer);
      tl.to(g, { opacity: 1, duration: Math.max(0.25, durationSec), ease: "power2.out" }, startSec);
    } else if (action.op === "erase") {
      const [rootId] = action.target.split(".");
      const objNode = renderedObjects.get(rootId);
      const writeNode = renderedWrites.get(rootId);
      const target = objNode?.root ?? writeNode?.root;
      if (target) {
        tl.to(target, { autoAlpha: 0, duration: Math.max(0.2, durationSec) }, startSec);
      }
      ctx.activeFigureSteps.delete(rootId);
      ctx.fadeTargetEffects([rootId], startSec, Math.max(0.2, durationSec));
    } else if (action.op === "clearRegion") {
      const dur = Math.max(0.25, durationSec);
      if (action.region === "figure") {
        ctx.fadeOutFigureIds(Array.from(ctx.activeFigureSteps.keys()), startSec, dur);
      } else {
        const nodes = ctx.revealedWritesByRegion.get(action.region) ?? [];
        const ids = ctx.revealedWriteIdsByRegion.get(action.region) ?? [];
        if (nodes.length > 0) {
          tl.to(nodes, { autoAlpha: 0, duration: dur }, startSec);
          ctx.revealedWritesByRegion.set(action.region, []);
        }
        if (ids.length > 0) {
          ctx.fadeTargetEffects(ids, startSec, dur);
          ctx.revealedWriteIdsByRegion.set(action.region, []);
        }
      }
    } else if (action.op === "animate") {
      bindPhysicsMotion(tl, action, lesson, startSec, Math.max(0.4, durationSec));
    } else if (action.op === "ask") {
      tl.call(
        () => {
          if (suppressCheckpoints || !playing) return;
          const key = `${stepId}:${action.question}`;
          if (firedCheckpoints.has(key)) return;
          firedCheckpoints.add(key);
          pause();
          emit("checkpoint", {
            stepId,
            question: action.question,
            choices: action.choices,
            answer: action.answer,
            explain: action.explain,
          });
        },
        undefined,
        startSec
      );
    }
  }

  function bindPhysicsMotion(
    tl: gsap.core.Timeline,
    action: Extract<Action, { op: "animate" }>,
    lesson: Lesson,
    startSec: number,
    durationSec: number
  ): void {
    const baseSpecs = extractObjectSpecs(lesson.steps);
    const targetSpec = baseSpecs.find((s) => s.id === action.target);
    if (!targetSpec || !worldTransform) return;

    const proxy = { p: 0 };
    const motion = action.motion;

    const applyProgress = (p: number) => {
      if (!worldTransform) return;
      const overrides = new Map<string, Record<string, unknown>>();
      if (motion.kind === "slide") {
        const startAt = motion.fromAt ?? (typeof targetSpec.params.at === "number" ? targetSpec.params.at : 0.72);
        const endAt = motion.toAt ?? 0.22;
        const tNorm = p;
        const frac =
          motion.v0 === 0 && motion.a !== 0
            ? tNorm * tNorm
            : (motion.v0 * tNorm + 0.5 * motion.a * tNorm * tNorm) /
              Math.max(0.001, motion.v0 + 0.5 * motion.a);
        const at = lerp(startAt, endAt, Math.max(0, Math.min(1, frac)));
        overrides.set(action.target, { at });
      } else if (motion.kind === "projectile") {
        // Compute analytical projectile position along the same scale as any reference trajectory or direct params
        const basePos = (targetSpec.params.pos as { x: number; y: number } | undefined) ?? { x: 0, y: 4 };
        const rad = (motion.angleDeg * Math.PI) / 180;
        const vx = motion.v0 * Math.cos(rad);
        const vy = motion.v0 * Math.sin(rad);
        const dy = Math.max(0, basePos.y);
        const totalT = (vy + Math.sqrt(Math.max(0, vy * vy + 2 * motion.g * dy))) / Math.max(0.01, motion.g);
        const t = totalT * Math.max(0, Math.min(1, p));
        // Apply identical visual span normalization if a matching trajectory object exists
        const trajObj = solvedScene
          ? Array.from(solvedScene.objects.values()).find((o) => o.type === "kin.trajectory")
          : undefined;
        const visScale = (trajObj?.geo.data.visScale as number | undefined) ?? 1;
        const startPt = (trajObj?.geo.data.start as { x: number; y: number } | undefined) ?? basePos;
        overrides.set(action.target, {
          pos: {
            x: startPt.x + vx * t * visScale,
            y: startPt.y + (vy * t - 0.5 * motion.g * t * t) * visScale,
          },
        });
      } else if (motion.kind === "circular") {
        const centerObj = solvedScene?.objects.get(motion.center.split(".")[0]);
        const cPos =
          (centerObj?.geo.data.center as { x: number; y: number } | undefined) ?? { x: 3, y: 3 };
        const ang = (motion.startAngleDeg * Math.PI) / 180 + motion.omega * durationSec * p;
        overrides.set(action.target, {
          pos: {
            x: cPos.x + Math.cos(ang) * motion.r,
            y: cPos.y + Math.sin(ang) * motion.r,
          },
        });
      } else if (motion.kind === "param") {
        overrides.set(action.target, { [motion.param]: lerp(motion.from, motion.to, p) });
      }
      if (overrides.size === 0) return;

      const updatedSpecs = extractObjectSpecs(lesson.steps, overrides);
      const updated = solveSpecs(updatedSpecs, registry);
      // Re-render target and any objects whose params reference target (e.g. forces on block)
      for (const id of updated.order) {
        const obj = updated.objects.get(id);
        const existing = renderedObjects.get(id);
        if (!obj || !existing) continue;
        const depends =
          id === action.target || JSON.stringify(obj.params).includes(`"${action.target}`);
        if (depends) {
          renderer.updateObjectInPlace(existing, obj, worldTransform);
        }
      }
    };

    tl.to(
      proxy,
      {
        p: 1,
        duration: durationSec,
        ease: "none",
        onUpdate: () => applyProgress(proxy.p),
      },
      startSec
    );
  }

  function startClockLoop(): void {
    if (rafId !== null) cancelAnimationFrame(rafId);
    if (!clockFn) return;
    const tick = () => {
      if (!playing || !clockFn || !masterTl) return;
      const t = Math.max(0, clockFn());
      masterTl.seek(Math.min(t, masterTl.duration()), false);
      if (playing) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopClockLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  function play(): void {
    if (!masterTl) return;
    playing = true;
    if (clockFn) {
      startClockLoop();
    } else {
      masterTl.play();
    }
  }

  function pause(): void {
    playing = false;
    stopClockLoop();
    masterTl?.pause();
  }

  function seek(timeSec: number): void {
    if (!masterTl) return;
    const clamped = Math.max(0, Math.min(timeSec, masterTl.duration()));
    // Allow re-triggering checkpoints at or after the seek target while skipping earlier ones
    firedCheckpoints.clear();
    if (currentPlan) {
      for (const item of currentPlan.items) {
        if (item.action.op === "ask" && item.startSec < clamped) {
          firedCheckpoints.add(`${item.stepId}:${item.action.question}`);
        }
      }
    }
    suppressCheckpoints = true;
    try {
      masterTl.seek(clamped, false);
    } finally {
      suppressCheckpoints = false;
    }
    currentStepId = findStepAt(clamped);
    emit("timeUpdate", {
      timeSec: clamped,
      durationSec: masterTl.duration(),
      stepId: currentStepId,
    });
  }

  function seekToStep(stepId: string): void {
    const info = currentPlan?.stepOffsetsSec[stepId];
    if (info) {
      seek(info.startSec + 0.01);
    }
  }

  function setRate(newRate: number): void {
    rate = Math.max(0.5, Math.min(2.5, newRate));
    masterTl?.timeScale(rate);
  }

  function setTheme(theme: ThemeName): void {
    themeName = theme;
    if (currentLesson && currentPlan) {
      const prevTime = masterTl?.time() ?? 0;
      const wasPlaying = playing;
      pause();
      buildMasterTimeline(currentLesson, currentPlan);
      seek(prevTime);
      if (wasPlaying) play();
    } else {
      renderer.setTheme(getTheme(themeName));
    }
  }

  function playQaSteps(steps: Step[], timings?: StepTiming[]): void {
    if (!worldTransform || !currentLesson) return;
    clearQaLayer();

    const qaTimings =
      timings ??
      (() => {
        let offset = 0;
        return steps.map((s) => {
          const t = estimateStepTiming(s, offset);
          offset += t.durationMs;
          return t;
        });
      })();

    const qaPlan = compileTimelinePlan({ steps }, qaTimings);
    // Warm up every unicode-range webfont chunk needed by this lesson immediately
    void ensureBoardFontsLoaded(themeName, renderer.collectRenderedText());

    const tl = gsap.timeline({ paused: false });
    tl.to({}, { duration: qaPlan.totalDurationSec }, 0);

    for (const item of qaPlan.items) {
      const a = item.action;
      if (a.op === "focus") {
        qaModifiedFocus = true;
        const brightRoots = new Set(a.targets.map((t) => t.split(".")[0]));
        const dimOpacity = a.dimOpacity ?? 0.3;
        const brightEls: SVGElement[] = [];
        const dimEls: SVGElement[] = [];
        renderedObjects.forEach((node, id) => {
          if (a.targets.length === 0 || brightRoots.has(id)) brightEls.push(node.focusWrap);
          else dimEls.push(node.focusWrap);
        });
        renderedWrites.forEach((node, id) => {
          if (node.region === "title") return;
          if (a.targets.length === 0 || brightRoots.has(id)) brightEls.push(node.focusWrap);
          else dimEls.push(node.focusWrap);
        });
        if (brightEls.length > 0) {
          tl.to(
            brightEls,
            { opacity: 1, duration: item.durationSec, ease: "power2.out", immediateRender: false },
            item.startSec
          );
        }
        if (dimEls.length > 0) {
          tl.to(
            dimEls,
            {
              opacity: dimOpacity,
              duration: item.durationSec,
              ease: "power2.out",
              immediateRender: false,
            },
            item.startSec
          );
        }
        for (const targetRef of a.targets) {
          const box = getTargetBBox(targetRef);
          if (!box) continue;
          const halo = renderer.renderFocusHalo(box, a.color, renderer.qaLayer);
          gsap.set(halo, { opacity: 0 });
          tl.to(
            halo,
            { opacity: 1, duration: item.durationSec, ease: "power2.out", immediateRender: false },
            item.startSec
          );
        }
      } else if (a.op === "indicate") {
        animateIndicateOnTimeline(
          tl,
          a.target,
          a.color,
          item.startSec,
          item.durationSec,
          renderer.qaLayer
        );
      } else if (a.op === "emphasize") {
        const box = getTargetBBox(a.target);
        if (!box) continue;
        const g = renderer.renderEmphasizeEffect(box, a.style, a.color, renderer.qaLayer);
        animateStrokeGroup(tl, g, item.startSec, item.durationSec);
      } else if (a.op === "highlight") {
        const box = getTargetBBox(a.target);
        if (!box) continue;
        const rect = renderer.renderHighlightEffect(box, a.color, renderer.qaLayer);
        const mode = rect.getAttribute("data-highlight-mode");
        if (mode === "outline") {
          gsap.set(rect, { opacity: 0 });
          tl.to(rect, { opacity: 0.85, duration: item.durationSec }, item.startSec);
        } else {
          const w = Number(rect.getAttribute("data-target-width") ?? 60);
          const op = Number(rect.getAttribute("data-target-opacity") ?? 0.65);
          gsap.set(rect, { opacity: 0 });
          tl.to(rect, { attr: { width: w }, opacity: op, duration: item.durationSec }, item.startSec);
        }
      } else if (a.op === "circle") {
        const box = getTargetBBox(a.target);
        if (!box) continue;
        const g = renderer.renderCircleEffect(box, a.color, renderer.qaLayer);
        animateStrokeGroup(tl, g, item.startSec, item.durationSec);
      } else if (a.op === "underline") {
        const box = getTargetBBox(a.target);
        if (!box) continue;
        const g = renderer.renderUnderlineEffect(box, a.color, renderer.qaLayer);
        animateStrokeGroup(tl, g, item.startSec, item.durationSec);
      } else if (a.op === "annotate") {
        const box = getTargetBBox(a.target);
        if (!box) continue;
        const g = renderer.renderAnnotateCallout(
          box,
          a.text,
          a.latex,
          a.side ?? "auto",
          a.color,
          renderer.qaLayer
        );
        tl.to(g, { opacity: 1, duration: item.durationSec }, item.startSec);
      }
    }

    qaTl = tl;
  }

  function clearQaLayer(): void {
    qaTl?.kill();
    qaTl = null;
    renderer.clearQa();
    if (qaModifiedFocus) {
      qaModifiedFocus = false;
      renderedObjects.forEach((node) => gsap.set(node.focusWrap, { opacity: 1 }));
      renderedWrites.forEach((node) => gsap.set(node.focusWrap, { opacity: 1 }));
      if (masterTl) {
        suppressCheckpoints = true;
        try {
          masterTl.seek(masterTl.time(), false);
        } finally {
          suppressCheckpoints = false;
        }
      }
    }
  }

  return {
    load(lesson: Lesson, timings?: StepTiming[]) {
      pause();
      currentLesson = lesson;
      currentTimings = timings;
      currentPlan = compileTimelinePlan(lesson, currentTimings);
      buildMasterTimeline(lesson, currentPlan);
      return currentPlan;
    },
    initStream(params) {
      pause();
      currentLesson = {
        id: params.id,
        title: params.title,
        meta: params.meta,
        board: params.board,
        steps: [],
      };
      currentTimings = [];
      currentPlan = null;
      renderer.setTheme(getTheme(themeName));
      renderer.clearAll();
      renderer.renderBackground(params.board);
    },
    appendStep(step: Step, timing: StepTiming) {
      return this.appendSteps([{ step, timing }]);
    },
    appendSteps(items: Array<{ step: Step; timing: StepTiming }>) {
      if (!currentLesson) {
        throw new Error("Call initStream() before appendStep()");
      }
      if (items.length === 0 && currentPlan) {
        return currentPlan;
      }
      const prevTime = masterTl?.time() ?? 0;
      const wasPlaying = playing;
      const prevFired = new Set(firedCheckpoints);

      currentLesson = {
        ...currentLesson,
        steps: [...currentLesson.steps, ...items.map((item) => item.step)],
      };
      currentTimings = [...(currentTimings ?? []), ...items.map((item) => item.timing)];
      currentPlan = compileTimelinePlan(currentLesson, currentTimings);

      // Rebuild deterministic SVG + GSAP timeline while seamlessly preserving playhead
      buildMasterTimeline(currentLesson, currentPlan);
      firedCheckpoints = prevFired;
      if (masterTl) {
        suppressCheckpoints = true;
        try {
          masterTl.seek(Math.min(prevTime, masterTl.duration()), false);
        } finally {
          suppressCheckpoints = false;
        }
        if (wasPlaying) {
          playing = true;
          if (clockFn) startClockLoop();
          else masterTl.play();
        }
      }
      return currentPlan;
    },
    setTheme,
    play,
    pause,
    seek,
    seekToStep,
    setRate,
    attachClock(fn) {
      clockFn = fn;
      if (playing && clockFn) startClockLoop();
      if (!clockFn) stopClockLoop();
    },
    playQaSteps,
    clearQaLayer,
    ensureFontsLoaded() {
      return ensureBoardFontsLoaded(themeName, renderer.collectRenderedText());
    },
    snapshot() {
      return renderer.snapshotSvgString();
    },
    getState() {
      return {
        playing,
        timeSec: masterTl?.time() ?? 0,
        durationSec: currentPlan?.totalDurationSec ?? 0,
        rate,
        theme: themeName,
        currentStepId,
      };
    },
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(fn as Listener<unknown>);
      return () => {
        set?.delete(fn as Listener<unknown>);
      };
    },
    destroy() {
      pause();
      masterTl?.kill();
      qaTl?.kill();
      listeners.clear();
      renderer.clearAll();
    },
  };
}
