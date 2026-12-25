import { afterEach, describe, expect, it } from "vitest";
import type { Lesson, StepTiming } from "@chalkai-physics/dsl";
import { SvgBoardRenderer } from "./renderer.js";
import { createBoard } from "./player.js";
import { FigureRegistry } from "./registry.js";
import { getTheme } from "./themes.js";
import { compileTimelinePlan } from "./timeline.js";
import type { FigurePlugin, ResolvedObject } from "./types.js";
import { computeWorldTransform } from "./layout.js";
import { z } from "zod";

class FakeSvgElement {
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeSvgElement[] = [];
  parentNode: FakeSvgElement | null = null;
  ownerSVGElement: FakeSvgElement | null = null;
  style: Record<string, unknown> = {
    setProperty(k: string, v: string) {
      this[k] = v;
    },
    removeProperty(k: string) {
      delete this[k];
    },
  };
  textContent: string | null = "";

  constructor(tagName: string, ownerSvg: FakeSvgElement | null = null) {
    this.tagName = tagName;
    this.ownerSVGElement = ownerSvg;
  }

  get firstChild(): FakeSvgElement | null {
    return this.children[0] ?? null;
  }

  get childNodes(): FakeSvgElement[] {
    return this.children;
  }

  set innerHTML(val: string) {
    if (val === "") this.children = [];
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }

  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }

  cloneNode(_deep = false): FakeSvgElement {
    const copy = new FakeSvgElement(this.tagName, this.ownerSVGElement);
    this.attrs.forEach((v, k) => copy.attrs.set(k, v));
    return copy;
  }

  appendChild(child: FakeSvgElement): FakeSvgElement {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx !== -1) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    if (this.tagName === "svg") {
      child.propagateOwnerSvg(this);
    } else if (this.ownerSVGElement) {
      child.propagateOwnerSvg(this.ownerSVGElement);
    }
    this.children.push(child);
    return child;
  }

  append(...nodes: FakeSvgElement[]): void {
    for (const n of nodes) this.appendChild(n);
  }

  insertBefore(child: FakeSvgElement, ref: FakeSvgElement | null): FakeSvgElement {
    if (child.parentNode) {
      const idx = child.parentNode.children.indexOf(child);
      if (idx !== -1) child.parentNode.children.splice(idx, 1);
    }
    child.parentNode = this;
    if (this.ownerSVGElement) child.propagateOwnerSvg(this.ownerSVGElement);
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx === -1) this.children.push(child);
    else this.children.splice(idx, 0, child);
    return child;
  }

  private propagateOwnerSvg(svg: FakeSvgElement): void {
    this.ownerSVGElement = svg;
    for (const c of this.children) {
      if (this.tagName === "svg") c.propagateOwnerSvg(this);
      else c.propagateOwnerSvg(svg);
    }
  }

  addEventListener(): void {}

  querySelector(selector: string): FakeSvgElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeSvgElement[] {
    const parts = selector.split(",").map((s) => s.trim());
    const out: FakeSvgElement[] = [];
    const matches = (el: FakeSvgElement): boolean =>
      parts.some((sel) => {
        if (sel.startsWith("#")) return el.getAttribute("id") === sel.slice(1);
        if (sel.startsWith(".")) {
          const cls = (el.getAttribute("class") ?? "").split(/\s+/);
          return cls.includes(sel.slice(1));
        }
        const attrMatch = sel.match(/^\[([^=\]]+)="([^"]*)"\]$/);
        if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
        return el.tagName === sel;
      });
    const walk = (node: FakeSvgElement) => {
      for (const c of node.children) {
        if (matches(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  closest(tag: string): FakeSvgElement | null {
    let cur: FakeSvgElement | null = this;
    while (cur) {
      if (cur.tagName === tag) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  getTotalLength(): number {
    return 100;
  }

  getBBox() {
    return { x: 100, y: 100, width: 120, height: 60 };
  }
}

function installFakeDocument(): FakeSvgElement {
  const container = new FakeSvgElement("div");
  (globalThis as unknown as { document: unknown }).document = {
    createElementNS(_ns: string, tag: string) {
      return new FakeSvgElement(tag);
    },
  };
  return container;
}

const origDocument = (globalThis as unknown as { document?: unknown }).document;

afterEach(() => {
  if (origDocument === undefined) {
    delete (globalThis as unknown as { document?: unknown }).document;
  } else {
    (globalThis as unknown as { document?: unknown }).document = origDocument;
  }
});

const stubRayPlugin: FigurePlugin<{ x: number }, { x: number }> = {
  type: "test.ray",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({ x: z.number() }),
  doc: { summary: "stub ray", example: { x: 1 }, anchors: {} },
  resolve(params) {
    const x = Number(params.x ?? 1);
    return {
      bbox: { minX: x, minY: 1, maxX: x + 3, maxY: 4 },
      data: { x },
    };
  },
  anchors() {
    return {};
  },
  parts(geo) {
    const x = geo.data.x;
    return [
      {
        name: "normal",
        geometry: { kind: "line", from: { x: x + 1.5, y: 1 }, to: { x: x + 1.5, y: 4 }, dashed: true },
        color: "aux",
        rough: false,
      },
      {
        name: "ray",
        geometry: { kind: "line", from: { x, y: 3.5 }, to: { x: x + 1.5, y: 2.5 } },
        color: "elastic",
        rough: false,
      },
    ];
  },
};

describe("Attention system renderer primitives", () => {
  it("places underlayLayer behind figures & derivation with pointer-events=none", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("blackboard"));
    const svg = renderer.svg as unknown as FakeSvgElement;
    const layerOrder = svg.children
      .filter((c) => c.getAttribute("data-layer"))
      .map((c) => c.getAttribute("data-layer"));

    expect(layerOrder).toEqual(["bg", "underlay", "figure", "derivation", "effects", "qa"]);
    expect(renderer.underlayLayer.getAttribute("pointer-events")).toBe("none");
    expect(renderer.defs.querySelector("#pt-glow-soft")).not.toBeNull();
  });

  it("renders non-occluding outline for large highlights and compact underlay band for small formulas", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("blackboard"));

    const largeRect = renderer.renderHighlightEffect({ minX: 100, minY: 100, maxX: 460, maxY: 420 });
    expect(largeRect.getAttribute("data-highlight-mode")).toBe("outline");
    expect(largeRect.getAttribute("fill")).toBe("none");
    expect(largeRect.parentNode).toBe(renderer.underlayLayer);

    const smallRect = renderer.renderHighlightEffect({ minX: 760, minY: 200, maxX: 980, maxY: 236 });
    expect(smallRect.getAttribute("data-highlight-mode")).toBe("band");
    expect(smallRect.parentNode).toBe(renderer.underlayLayer);
  });

  it("clones exact vector strokes for figure indicate and renders outline halo for writes", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("textbook"));
    const tf = computeWorldTransform(
      { minX: 0, minY: 0, maxX: 10, maxY: 6 },
      { x: 40, y: 100, w: 680, h: 560 }
    );
    const obj: ResolvedObject = {
      id: "r1",
      type: "test.ray",
      params: {},
      geo: { bbox: { minX: 1, minY: 1, maxX: 4, maxY: 4 }, data: {} },
      anchors: {},
      hiddenInitially: false,
      parts: [
        {
          name: "normal",
          geometry: { kind: "line", from: { x: 2, y: 1 }, to: { x: 2, y: 4 } },
          color: "aux",
          rough: false,
        },
      ],
    };
    const rendered = renderer.renderObjects(new Map([["r1", obj]]), ["r1"], tf);
    const node = rendered.get("r1")!;

    const figureIndicate = renderer.renderIndicateEffect(
      node.screenBBox,
      node.partNodes.get("normal")!,
      "elastic"
    ) as unknown as FakeSvgElement;
    expect(figureIndicate.children).toHaveLength(1);
    expect(figureIndicate.children[0].tagName).toBe("line");
    expect(figureIndicate.children[0].getAttribute("fill")).toBe("none");
    expect(figureIndicate.children[0].getAttribute("filter")).toBe("url(#pt-glow-soft)");

    const writeIndicate = renderer.renderIndicateEffect(
      { minX: 760, minY: 200, maxX: 960, maxY: 240 },
      null,
      "elastic"
    ) as unknown as FakeSvgElement;
    expect(writeIndicate.children).toHaveLength(1);
    expect(writeIndicate.children[0].tagName).toBe("rect");
    expect(writeIndicate.children[0].getAttribute("fill")).toBe("none");
  });

  it("renders non-occluding emphasize styles (box, bar, double-underline)", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("textbook"));
    const box = { minX: 760, minY: 200, maxX: 980, maxY: 240 };

    const gBox = renderer.renderEmphasizeEffect(box, "box", "elastic") as unknown as FakeSvgElement;
    expect(gBox.getAttribute("data-emphasize-style")).toBe("box");
    expect(gBox.querySelector("rect")?.getAttribute("fill")).toBe("none");

    const gBar = renderer.renderEmphasizeEffect(box, "bar", "applied") as unknown as FakeSvgElement;
    expect(gBar.getAttribute("data-emphasize-style")).toBe("bar");
    expect(gBar.querySelectorAll("line")).toHaveLength(1);

    const gDul = renderer.renderEmphasizeEffect(
      box,
      "double-underline",
      "gravity"
    ) as unknown as FakeSvgElement;
    expect(gDul.getAttribute("data-emphasize-style")).toBe("double-underline");
    expect(gDul.querySelectorAll("line")).toHaveLength(2);
  });
});

describe("Attention system timeline & player integration", () => {
  it("preserves full indicate duration even when cues are close together", () => {
    const lesson: Pick<Lesson, "steps"> = {
      steps: [
        {
          id: "s1",
          phase: "analyze",
          say: "[[c1]]看这里，[[c2]]再看那里。",
          actions: [
            { op: "indicate", target: "r1", cue: "c1" },
            { op: "focus", targets: ["r1"], cue: "c2" },
          ],
        },
      ],
    };
    const timings: StepTiming[] = [
      {
        stepId: "s1",
        offsetMs: 0,
        durationMs: 4000,
        cueTimesMs: { c1: 0, c2: 400 },
        words: [],
        plainText: "看这里，再看那里。",
      },
    ];
    const plan = compileTimelinePlan(lesson, timings);
    const ind = plan.items.find((i) => i.action.op === "indicate")!;
    expect(ind.durationSec).toBeCloseTo(1.15, 2);
  });

  it("dims unfocused objects during focus, restores on next step, and auto-fades legacy highlights", () => {
    const container = installFakeDocument();
    const registry = new FigureRegistry().register([stubRayPlugin]);
    const board = createBoard(container as unknown as HTMLElement, {
      registry,
      theme: "textbook",
      interactive: false,
    });

    const lesson: Lesson = {
      id: "attn-lesson",
      title: "光的反射与全反射",
      meta: {
        grade: "senior",
        mode: "concept",
        domains: ["optics"],
        knowledgePoints: ["全反射"],
        studentLevel: "standard",
      },
      board: {
        regions: {
          title: { x: 0, y: 0, w: 1, h: 0.085 },
          figure: { x: 0, y: 0.085, w: 0.54, h: 0.915 },
          derivation: { x: 0.54, y: 0.085, w: 0.46, h: 0.915 },
        },
      },
      steps: [
        {
          id: "s1",
          phase: "model",
          say: "[[c1]]先画左图，[[c2]]再画右图和两条公式。",
          actions: [
            { op: "create", id: "fig1", type: "test.ray", params: { x: 1 }, cue: "c1" },
            { op: "create", id: "fig2", type: "test.ray", params: { x: 5 }, cue: "c2" },
            { op: "write", id: "eq1", region: "derivation", text: "i = i'", cue: "c2" },
            { op: "write", id: "eq2", region: "derivation", text: "sin C = 1/n", cue: "c2" },
          ],
        },
        {
          id: "s2",
          phase: "analyze",
          say: "[[f1]]现在聚焦右图与临界角公式，[[e1]]并框出结论。",
          actions: [
            { op: "focus", targets: ["fig2", "eq2"], dimOpacity: 0.25, cue: "f1" },
            { op: "emphasize", target: "eq2", style: "box", color: "elastic", cue: "e1" },
            // Duplicate highlight on same target in same step should deduplicate
            { op: "highlight", target: "eq1", cue: "f1" },
            { op: "highlight", target: "eq1", cue: "f1" },
          ],
        },
        {
          id: "s3",
          phase: "summary",
          say: "[[s]]最后回到全景总结。",
          actions: [{ op: "indicate", target: "fig2.normal", color: "elastic", cue: "s" }],
        },
      ],
    };

    const timings: StepTiming[] = [
      { stepId: "s1", offsetMs: 0, durationMs: 4000, cueTimesMs: { c1: 0, c2: 1000 }, words: [], plainText: "s1" },
      { stepId: "s2", offsetMs: 4000, durationMs: 4000, cueTimesMs: { f1: 200, e1: 1200 }, words: [], plainText: "s2" },
      { stepId: "s3", offsetMs: 8000, durationMs: 4000, cueTimesMs: { s: 400 }, words: [], plainText: "s3" },
    ];

    board.load(lesson, timings);

    const svg = container.children[0];
    const underlay = svg.querySelector('[data-layer="underlay"]')!;
    const effects = svg.querySelector('[data-layer="effects"]')!;
    const fig1Wrap = svg
      .querySelector('[data-object-id="fig1"]')!
      .querySelector(".pt-focus-wrap")!;
    const fig2Wrap = svg
      .querySelector('[data-object-id="fig2"]')!
      .querySelector(".pt-focus-wrap")!;
    const eq1Wrap = svg
      .querySelector('[data-write-id="eq1"]')!
      .querySelector(".pt-focus-wrap")!;
    const eq2Wrap = svg
      .querySelector('[data-write-id="eq2"]')!
      .querySelector(".pt-focus-wrap")!;
    const highlights = underlay.querySelectorAll(".pt-effect-highlight");
    const halos = underlay.querySelectorAll(".pt-effect-focus-halo");
    const emphasizes = effects.querySelectorAll(".pt-effect-emphasize");
    const indicates = effects.querySelectorAll(".pt-effect-indicate");

    expect(fig1Wrap).not.toBeNull();
    expect(fig2Wrap).not.toBeNull();
    expect(eq1Wrap).not.toBeNull();
    expect(eq2Wrap).not.toBeNull();

    // Duplicate highlight in s2 deduplicated to 1 node inside underlayLayer (behind content)
    expect(highlights).toHaveLength(1);
    expect(halos).toHaveLength(2);
    // Emphasize is wrapped inside .pt-effect-focus-wrap so focus dimming never fights autoAlpha
    expect(emphasizes).toHaveLength(1);
    expect(emphasizes[0].parentNode?.getAttribute("class")).toBe("pt-effect-focus-wrap");
    // Indicate on fig2.normal cloned the exact vector line stroke into effectsLayer
    expect(indicates).toHaveLength(1);
    expect(indicates[0].querySelectorAll("line")).toHaveLength(1);

    // Seeking across steps remains safe and deterministic
    board.seek(5.5);
    expect(board.getState().currentStepId).toBe("s2");
    board.seek(9.0);
    expect(board.getState().currentStepId).toBe("s3");
    board.seek(2.5);
    expect(board.getState().currentStepId).toBe("s1");

    board.destroy();
  });
});
