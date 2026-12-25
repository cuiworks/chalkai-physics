import { afterEach, describe, expect, it } from "vitest";
import {
  collectStrokeElements,
  extractPathWorldPoints,
  SvgBoardRenderer,
} from "./renderer.js";
import { computeWorldTransform } from "./layout.js";
import { getTheme } from "./themes.js";
import type { ResolvedObject } from "./types.js";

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
  };
  textContent: string | null = "";
  listeners = new Map<string, Array<(e: unknown) => void>>();

  constructor(tagName: string, ownerSvg: FakeSvgElement | null = null) {
    this.tagName = tagName;
    this.ownerSVGElement = ownerSvg;
  }

  get firstChild(): FakeSvgElement | null {
    return this.children[0] ?? null;
  }

  set innerHTML(val: string) {
    if (val === "") {
      this.children = [];
    }
  }

  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
  }

  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }

  appendChild(child: FakeSvgElement): FakeSvgElement {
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
      if (this.tagName === "svg") {
        c.propagateOwnerSvg(this);
      } else {
        c.propagateOwnerSvg(svg);
      }
    }
  }

  addEventListener(type: string, fn: (e: unknown) => void): void {
    const arr = this.listeners.get(type) ?? [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }

  querySelector(selector: string): FakeSvgElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector: string): FakeSvgElement[] {
    const parts = selector.split(",").map((s) => s.trim());
    const out: FakeSvgElement[] = [];
    const matches = (el: FakeSvgElement): boolean =>
      parts.some((sel) => {
        if (sel.startsWith("#")) return el.getAttribute("id") === sel.slice(1);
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

describe("extractPathWorldPoints", () => {
  it("parses absolute and relative SVG path commands into world coordinates", () => {
    const pts = extractPathWorldPoints("M 1 2 Q 3 6 5 2 l 2 -1 h 3 v 4");
    expect(pts).toEqual([
      { x: 1, y: 2 },
      { x: 3, y: 6 },
      { x: 5, y: 2 },
      { x: 7, y: 1 },
      { x: 10, y: 1 },
      { x: 10, y: 5 },
    ]);
  });
});

describe("SvgBoardRenderer precise hit areas & pointer-events", () => {
  const tf = computeWorldTransform(
    { minX: 0, minY: 0, maxX: 10, maxY: 6 },
    { x: 40, y: 100, w: 720, h: 720 }
  );

  function makeDiagonalArrow(id: string, x1: number, y1: number, x2: number, y2: number): ResolvedObject {
    return {
      id,
      type: "mech.force",
      params: {},
      geo: { bbox: { minX: x1, minY: y1, maxX: x2, maxY: y2 }, data: {} },
      anchors: {},
      hiddenInitially: false,
      parts: [
        {
          name: "shaft",
          geometry: { kind: "line", from: { x: x1, y: y1 }, to: { x: x2, y: y2 } },
          color: "gravity",
          rough: false,
        },
        {
          name: "orbit",
          geometry: { kind: "circle", center: { x: 5, y: 3 }, r: 2, fill: false },
          color: "aux",
          rough: false,
        },
        {
          name: "curve",
          geometry: { kind: "path", d: "M 2 1 Q 4 5 6 1" },
          color: "applied",
          rough: false,
        },
      ],
    };
  }

  it("sets pointer-events=none on effectsLayer and qaLayer so highlights never block clicks", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("textbook"));
    expect(renderer.effectsLayer.getAttribute("pointer-events")).toBe("none");
    expect(renderer.qaLayer.getAttribute("pointer-events")).toBe("none");
  });

  it("renders per-part geometry hit areas (not a root AABB rect) and excludes them from stroke animations", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("textbook"));
    const obj = makeDiagonalArrow("f1", 1, 1, 8, 5);
    const map = new Map([[obj.id, obj]]);
    const rendered = renderer.renderObjects(map, [obj.id], tf, renderer.figureWorldLayer, () => {});
    const node = rendered.get("f1")!;

    // Root starts hidden so unrevealed objects cannot intercept pointer events
    expect(node.root.style.visibility).toBe("hidden");

    // No giant AABB rect directly under root
    const rootDirectHit = (node.root as unknown as FakeSvgElement).children.find(
      (c) => c.getAttribute("data-hit-area") === "true"
    );
    expect(rootDirectHit).toBeUndefined();

    // Line part gets a wide transparent line hit-area
    const shaftGroup = node.partNodes.get("shaft")! as unknown as FakeSvgElement;
    const shaftHit = shaftGroup.querySelector('[data-hit-area="true"]');
    expect(shaftHit?.tagName).toBe("line");
    expect(shaftHit?.getAttribute("stroke")).toBe("transparent");
    expect(Number(shaftHit?.getAttribute("stroke-width"))).toBeGreaterThanOrEqual(18);

    // Large hollow circle keeps fill="none" so objects inside remain clickable
    const orbitGroup = node.partNodes.get("orbit")! as unknown as FakeSvgElement;
    const orbitHit = orbitGroup.querySelector('[data-hit-area="true"]');
    expect(orbitHit?.tagName).toBe("circle");
    expect(orbitHit?.getAttribute("fill")).toBe("none");
    expect(orbitHit?.getAttribute("stroke")).toBe("transparent");

    // Path geometry computes real bbox from path commands instead of hardcoded origin
    const curveStartScreen = tf.toScreen({ x: 2, y: 1 });
    const curveEndScreen = tf.toScreen({ x: 6, y: 1 });
    expect(node.screenBBox.minX).toBeLessThanOrEqual(curveStartScreen.x);
    expect(node.screenBBox.maxX).toBeGreaterThanOrEqual(curveEndScreen.x);

    // Stroke animation collector skips all hit-area geometry elements
    const strokes = collectStrokeElements(node.root);
    expect(strokes.every((el) => el.getAttribute("data-hit-area") !== "true")).toBe(true);
    expect(strokes.length).toBe(3);
  });

  it("updates per-part hit-area coordinates during updateObjectInPlace animations", () => {
    const container = installFakeDocument();
    const renderer = new SvgBoardRenderer(container as unknown as HTMLElement, getTheme("textbook"));
    const obj1 = makeDiagonalArrow("f1", 1, 1, 2, 2);
    const rendered = renderer.renderObjects(
      new Map([[obj1.id, obj1]]),
      [obj1.id],
      tf,
      renderer.figureWorldLayer,
      () => {}
    );
    const node = rendered.get("f1")!;
    const beforeHit = (node.partNodes.get("shaft")! as unknown as FakeSvgElement).querySelector(
      '[data-hit-area="true"]'
    )!;
    const beforeX1 = Number(beforeHit.getAttribute("x1"));

    const obj2 = makeDiagonalArrow("f1", 6, 4, 8, 5);
    renderer.updateObjectInPlace(node, obj2, tf);
    const afterHit = (node.partNodes.get("shaft")! as unknown as FakeSvgElement).querySelector(
      '[data-hit-area="true"]'
    )!;
    const afterX1 = Number(afterHit.getAttribute("x1"));

    expect(afterX1).toBeCloseTo(tf.toScreen({ x: 6, y: 4 }).x, 2);
    expect(afterX1).not.toBeCloseTo(beforeX1, 1);
  });

  it("adds transparent hit rect to clickable write items and omits all hit areas when interactive=false", () => {
    const container1 = installFakeDocument();
    const interactiveRenderer = new SvgBoardRenderer(
      container1 as unknown as HTMLElement,
      getTheme("textbook"),
      { interactive: true }
    );
    const writeNode = interactiveRenderer.renderWriteItem(
      {
        id: "eq1",
        region: "derivation",
        page: 0,
        x: 820,
        y: 160,
        width: 240,
        height: 36,
        scale: 1,
        align: "left",
        latex: "F = ma",
      },
      "ink",
      interactiveRenderer.derivationLayer,
      () => {}
    );
    const writeHit = (writeNode.root as unknown as FakeSvgElement).querySelector(
      '[data-hit-area="true"]'
    );
    expect(writeHit?.tagName).toBe("rect");
    expect(writeHit?.getAttribute("fill")).toBe("transparent");

    const container2 = installFakeDocument();
    const staticRenderer = new SvgBoardRenderer(
      container2 as unknown as HTMLElement,
      getTheme("textbook"),
      { interactive: false }
    );
    const obj = makeDiagonalArrow("f1", 1, 1, 8, 5);
    staticRenderer.renderObjects(
      new Map([[obj.id, obj]]),
      [obj.id],
      tf,
      staticRenderer.figureWorldLayer,
      () => {}
    );
    staticRenderer.renderWriteItem(
      {
        id: "eq1",
        region: "derivation",
        page: 0,
        x: 820,
        y: 160,
        width: 240,
        height: 36,
        scale: 1,
        align: "left",
        latex: "F = ma",
      },
      "ink",
      staticRenderer.derivationLayer,
      () => {}
    );
    expect(
      (staticRenderer.svg as unknown as FakeSvgElement).querySelectorAll('[data-hit-area="true"]')
    ).toHaveLength(0);
  });
});
