import rough from "roughjs";
import type { BoardLayout, EmphasizeStyle, RegionName, StyleColor, Vec2 } from "@chalkai-physics/dsl";
import { hashString, type BBox } from "./math.js";
import { renderLatexToSvg } from "./mathjax.js";
import {
  BOARD_HEIGHT,
  BOARD_WIDTH,
  estimateTextWidthPx,
  placeLabels,
  regionToScreen,
  type LabelCandidate,
  type LaidOutWriteItem,
  type WorldTransform,
} from "./layout.js";
import { resolveColor, type Theme } from "./themes.js";
import type { DrawPart, ResolvedObject } from "./types.js";

const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | undefined> = {}
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

export interface RenderedObjectNodes {
  id: string;
  root: SVGGElement;
  focusWrap: SVGGElement;
  partNodes: Map<string, SVGGElement>;
  screenBBox: BBox;
}

export interface RenderedWriteNodes {
  id: string;
  region: RegionName;
  page: number;
  root: SVGGElement;
  focusWrap: SVGGElement;
  clipRect: SVGRectElement;
  targetWidth: number;
  screenBBox: BBox;
}

export function extractPathWorldPoints(d: string): Vec2[] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const points: Vec2[] = [];
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const isCmd = (tok: string) => /^[a-zA-Z]$/.test(tok);
  const nextNum = (): number | null => {
    if (i >= tokens.length || isCmd(tokens[i])) return null;
    const n = Number(tokens[i++]);
    return Number.isFinite(n) ? n : null;
  };
  const push = (x: number, y: number) => {
    points.push({ x, y });
  };

  while (i < tokens.length) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++];
    } else if (!cmd) {
      break;
    }

    const rel = cmd === cmd.toLowerCase();
    const upper = cmd.toUpperCase();

    if (upper === "Z") {
      cx = sx;
      cy = sy;
      cmd = "";
      continue;
    }

    if (upper === "H") {
      const x = nextNum();
      if (x === null) break;
      cx = rel ? cx + x : x;
      push(cx, cy);
    } else if (upper === "V") {
      const y = nextNum();
      if (y === null) break;
      cy = rel ? cy + y : y;
      push(cx, cy);
    } else if (upper === "M" || upper === "L" || upper === "T") {
      const x = nextNum();
      const y = nextNum();
      if (x === null || y === null) break;
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      if (upper === "M") {
        sx = cx;
        sy = cy;
        cmd = rel ? "l" : "L";
      }
      push(cx, cy);
    } else if (upper === "Q" || upper === "S") {
      const x1 = nextNum();
      const y1 = nextNum();
      const x = nextNum();
      const y = nextNum();
      if (x1 === null || y1 === null || x === null || y === null) break;
      push(rel ? cx + x1 : x1, rel ? cy + y1 : y1);
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      push(cx, cy);
    } else if (upper === "C") {
      const x1 = nextNum();
      const y1 = nextNum();
      const x2 = nextNum();
      const y2 = nextNum();
      const x = nextNum();
      const y = nextNum();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x === null || y === null) break;
      push(rel ? cx + x1 : x1, rel ? cy + y1 : y1);
      push(rel ? cx + x2 : x2, rel ? cy + y2 : y2);
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      push(cx, cy);
    } else if (upper === "A") {
      const rx = nextNum();
      const ry = nextNum();
      const rot = nextNum();
      const large = nextNum();
      const sweep = nextNum();
      const x = nextNum();
      const y = nextNum();
      if (
        rx === null ||
        ry === null ||
        rot === null ||
        large === null ||
        sweep === null ||
        x === null ||
        y === null
      ) {
        break;
      }
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      push(cx, cy);
    } else {
      break;
    }
  }

  return points;
}

export class SvgBoardRenderer {
  readonly svg: SVGSVGElement;
  readonly bgLayer: SVGGElement;
  readonly underlayLayer: SVGGElement;
  readonly figureWorldLayer: SVGGElement;
  readonly derivationLayer: SVGGElement;
  readonly effectsLayer: SVGGElement;
  readonly qaLayer: SVGGElement;
  readonly defs: SVGDefsElement;

  private rc: ReturnType<typeof rough.svg>;
  private theme: Theme;
  private interactive: boolean;
  private clipSeq = 0;

  constructor(container: HTMLElement, theme: Theme, options?: { interactive?: boolean }) {
    this.theme = theme;
    this.interactive = options?.interactive ?? true;
    this.svg = svgEl("svg", {
      viewBox: `0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}`,
      preserveAspectRatio: "xMidYMid meet",
      class: "pt-board-svg",
    });
    this.svg.style.width = "100%";
    this.svg.style.height = "100%";
    this.svg.style.display = "block";
    this.svg.style.userSelect = "none";
    this.applySvgTypography();

    this.defs = svgEl("defs");
    this.ensureTypographyStyle();
    this.ensureGlowFilters();
    this.bgLayer = svgEl("g", { "data-layer": "bg" });
    this.underlayLayer = svgEl("g", { "data-layer": "underlay", "pointer-events": "none" });
    this.figureWorldLayer = svgEl("g", { "data-layer": "figure" });
    this.derivationLayer = svgEl("g", { "data-layer": "derivation" });
    this.effectsLayer = svgEl("g", { "data-layer": "effects", "pointer-events": "none" });
    this.qaLayer = svgEl("g", { "data-layer": "qa", "pointer-events": "none" });

    this.svg.append(
      this.defs,
      this.bgLayer,
      this.underlayLayer,
      this.figureWorldLayer,
      this.derivationLayer,
      this.effectsLayer,
      this.qaLayer
    );

    container.innerHTML = "";
    container.appendChild(this.svg);
    this.rc = rough.svg(this.svg);
  }

  private applySvgTypography(): void {
    this.svg.style.fontFamily = this.theme.fonts.text;
    this.svg.style.fontWeight = String(this.theme.fonts.textWeight);
    this.svg.style.fontSynthesis = "none";
    this.svg.style.textRendering = "geometricPrecision";
    this.svg.style.fontKerning = "normal";
    this.svg.style.fontVariantLigatures = "none";
    this.svg.style.direction = "ltr";
    this.svg.style.setProperty("-webkit-text-size-adjust", "100%");
    this.svg.style.setProperty("text-size-adjust", "100%");
  }

  private ensureTypographyStyle(): void {
    if (this.defs.querySelector("#pt-board-typography")) return;
    const styleEl = svgEl("style", { id: "pt-board-typography" });
    styleEl.textContent = [
      ".pt-board-svg{font-synthesis:none;text-rendering:geometricPrecision;font-kerning:normal;font-variant-ligatures:none;-webkit-text-size-adjust:100%;text-size-adjust:100%;}",
      ".pt-board-svg text,.pt-board-svg tspan{font-synthesis:none;text-rendering:geometricPrecision;font-kerning:normal;font-variant-ligatures:none;}",
    ].join("");
    this.defs.appendChild(styleEl);
  }

  private ensureGlowFilters(): void {
    if (this.defs.querySelector("#pt-glow-soft")) return;
    const filter = svgEl("filter", {
      id: "pt-glow-soft",
      x: "-25%",
      y: "-25%",
      width: "150%",
      height: "150%",
    });
    filter.appendChild(
      svgEl("feGaussianBlur", {
        in: "SourceGraphic",
        stdDeviation: 3.5,
        result: "blur",
      })
    );
    const merge = svgEl("feMerge");
    merge.appendChild(svgEl("feMergeNode", { in: "blur" }));
    merge.appendChild(svgEl("feMergeNode", { in: "SourceGraphic" }));
    filter.appendChild(merge);
    this.defs.appendChild(filter);
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.applySvgTypography();
  }

  clearAll(): void {
    this.defs.innerHTML = "";
    this.ensureTypographyStyle();
    this.ensureGlowFilters();
    this.bgLayer.innerHTML = "";
    this.underlayLayer.innerHTML = "";
    this.figureWorldLayer.innerHTML = "";
    this.derivationLayer.innerHTML = "";
    this.effectsLayer.innerHTML = "";
    this.qaLayer.innerHTML = "";
    this.clipSeq = 0;
  }

  clearQa(): void {
    this.qaLayer.innerHTML = "";
  }

  renderBackground(layout: BoardLayout): void {
    this.bgLayer.innerHTML = "";
    const theme = this.theme;

    // Background fill
    this.bgLayer.appendChild(
      svgEl("rect", {
        x: 0,
        y: 0,
        width: BOARD_WIDTH,
        height: BOARD_HEIGHT,
        fill: theme.background,
        rx: 12,
      })
    );

    // Subtle dot grid pattern
    if (theme.gridColor) {
      const patternId = "pt-dot-grid";
      const pattern = svgEl("pattern", {
        id: patternId,
        width: 28,
        height: 28,
        patternUnits: "userSpaceOnUse",
      });
      pattern.appendChild(
        svgEl("circle", {
          cx: 14,
          cy: 14,
          r: 1.2,
          fill: theme.gridColor,
        })
      );
      this.defs.appendChild(pattern);
      this.bgLayer.appendChild(
        svgEl("rect", {
          x: 0,
          y: 0,
          width: BOARD_WIDTH,
          height: BOARD_HEIGHT,
          fill: `url(#${patternId})`,
        })
      );
    }

    // Subtle region dividers (title underline & figure/derivation vertical divider)
    const titleRect = regionToScreen(layout.regions.title);
    const figRect = regionToScreen(layout.regions.figure);
    const derivRect = regionToScreen(layout.regions.derivation);

    const drawDivider = (x1: number, y1: number, x2: number, y2: number, seed: number) => {
      if (theme.rough) {
        const node = this.rc.line(x1, y1, x2, y2, {
          stroke: theme.dividerColor,
          strokeWidth: 1.5,
          roughness: 0.6,
          seed,
        });
        this.bgLayer.appendChild(node);
      } else {
        this.bgLayer.appendChild(
          svgEl("line", {
            x1,
            y1,
            x2,
            y2,
            stroke: theme.dividerColor,
            "stroke-width": 1.2,
          })
        );
      }
    };

    drawDivider(24, titleRect.y + titleRect.h, BOARD_WIDTH - 24, titleRect.y + titleRect.h, 101);
    if (Math.abs(derivRect.x - (figRect.x + figRect.w)) < 20) {
      drawDivider(
        derivRect.x,
        titleRect.y + titleRect.h + 14,
        derivRect.x,
        BOARD_HEIGHT - 24,
        102
      );
    } else if (Math.abs(derivRect.y - (figRect.y + figRect.h)) < 20) {
      // Stacked (portrait) layout: horizontal divider between figure and derivation
      drawDivider(24, derivRect.y, BOARD_WIDTH - 24, derivRect.y, 103);
    }

    // Outer border
    this.bgLayer.appendChild(
      svgEl("rect", {
        x: 1,
        y: 1,
        width: BOARD_WIDTH - 2,
        height: BOARD_HEIGHT - 2,
        fill: "none",
        stroke: theme.frameColor,
        "stroke-width": theme.name === "blackboard" ? 8 : 2,
        rx: 12,
      })
    );
  }

  private renderPart(
    objId: string,
    part: DrawPart,
    tf: WorldTransform,
    labelPosOverride?: Vec2
  ): { group: SVGGElement; bbox: BBox } {
    const group = svgEl("g", {
      "data-part": part.name,
      opacity: part.opacity ?? 1,
    });
    const stroke = resolveColor(this.theme, part.color);
    const strokeWidth = part.strokeWidth ?? this.theme.strokeWidth;
    const hitStrokeWidth = Math.max(18, strokeWidth + 14);
    const useRough = part.rough !== false && this.theme.rough !== null;
    const seed = hashString(`${objId}:${part.name}`);
    const g = part.geometry;

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    const track = (p: Vec2, pad = 4) => {
      minX = Math.min(minX, p.x - pad);
      minY = Math.min(minY, p.y - pad);
      maxX = Math.max(maxX, p.x + pad);
      maxY = Math.max(maxY, p.y + pad);
    };

    const roughOpts = (dashed?: boolean, fill?: boolean, fillOpacity?: number) => ({
      stroke,
      strokeWidth,
      roughness: this.theme.rough?.roughness ?? 0,
      bowing: this.theme.rough?.bowing ?? 0,
      seed,
      strokeLineDash: dashed ? [9, 6] : undefined,
      fill: fill ? stroke : undefined,
      fillStyle: fill ? ("hachure" as const) : undefined,
      fillWeight: 1,
      hachureGap: 7,
      hachureAngle: -41,
      fillLineDash: undefined,
      ...(fillOpacity !== undefined ? {} : {}),
    });

    if (g.kind === "line") {
      const a = tf.toScreen(g.from);
      const b = tf.toScreen(g.to);
      track(a);
      track(b);
      if (useRough) {
        group.appendChild(this.rc.line(a.x, a.y, b.x, b.y, roughOpts(g.dashed)));
      } else {
        group.appendChild(
          svgEl("line", {
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            stroke,
            "stroke-width": strokeWidth,
            "stroke-linecap": "round",
            "stroke-dasharray": g.dashed ? "9 6" : undefined,
          })
        );
      }
      if (this.interactive) {
        group.appendChild(
          svgEl("line", {
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            stroke: "transparent",
            "stroke-width": hitStrokeWidth,
            "stroke-linecap": "round",
            "data-hit-area": "true",
          })
        );
      }
    } else if (g.kind === "polyline") {
      const pts = g.points.map((p) => tf.toScreen(p));
      pts.forEach((p) => track(p));
      const tuples: [number, number][] = pts.map((p) => [p.x, p.y]);
      const pointsAttr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
      if (g.fill && g.closed) {
        const fillPoly = svgEl("polygon", {
          points: pointsAttr,
          fill: stroke,
          "fill-opacity": g.fillOpacity ?? 0.08,
          stroke: "none",
          "data-fill-only": "true",
        });
        group.appendChild(fillPoly);
      }
      if (useRough) {
        const node = g.closed
          ? this.rc.polygon(tuples, roughOpts(g.dashed, false))
          : this.rc.linearPath(tuples, roughOpts(g.dashed, false));
        group.appendChild(node);
      } else {
        const el = g.closed
          ? svgEl("polygon", {
              points: pointsAttr,
              fill: "none",
              stroke,
              "stroke-width": strokeWidth,
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
              "stroke-dasharray": g.dashed ? "9 6" : undefined,
            })
          : svgEl("polyline", {
              points: pointsAttr,
              fill: "none",
              stroke,
              "stroke-width": strokeWidth,
              "stroke-linejoin": "round",
              "stroke-linecap": "round",
              "stroke-dasharray": g.dashed ? "9 6" : undefined,
            });
        group.appendChild(el);
      }
      if (this.interactive && pts.length > 0) {
        group.appendChild(
          g.closed
            ? svgEl("polygon", {
                points: pointsAttr,
                fill: g.fill ? "transparent" : "none",
                stroke: "transparent",
                "stroke-width": hitStrokeWidth,
                "stroke-linejoin": "round",
                "data-hit-area": "true",
              })
            : svgEl("polyline", {
                points: pointsAttr,
                fill: "none",
                stroke: "transparent",
                "stroke-width": hitStrokeWidth,
                "stroke-linejoin": "round",
                "stroke-linecap": "round",
                "data-hit-area": "true",
              })
        );
      }
    } else if (g.kind === "circle") {
      const c = tf.toScreen(g.center);
      const r = tf.toScreenLen(g.r);
      track({ x: c.x - r, y: c.y - r });
      track({ x: c.x + r, y: c.y + r });
      if (g.fill) {
        group.appendChild(
          svgEl("circle", {
            cx: c.x,
            cy: c.y,
            r,
            fill: stroke,
            "fill-opacity": g.fillOpacity ?? 0.1,
            stroke: "none",
            "data-fill-only": "true",
          })
        );
      }
      if (useRough) {
        group.appendChild(this.rc.circle(c.x, c.y, r * 2, roughOpts(g.dashed, false)));
      } else {
        group.appendChild(
          svgEl("circle", {
            cx: c.x,
            cy: c.y,
            r,
            fill: "none",
            stroke,
            "stroke-width": strokeWidth,
            "stroke-dasharray": g.dashed ? "9 6" : undefined,
          })
        );
      }
      if (this.interactive) {
        group.appendChild(
          svgEl("circle", {
            cx: c.x,
            cy: c.y,
            r,
            fill: g.fill || r <= 24 ? "transparent" : "none",
            stroke: "transparent",
            "stroke-width": hitStrokeWidth,
            "data-hit-area": "true",
          })
        );
      }
    } else if (g.kind === "ellipse") {
      const c = tf.toScreen(g.center);
      const rx = tf.toScreenLen(g.rx);
      const ry = tf.toScreenLen(g.ry);
      track({ x: c.x - rx, y: c.y - ry });
      track({ x: c.x + rx, y: c.y + ry });
      if (useRough) {
        group.appendChild(this.rc.ellipse(c.x, c.y, rx * 2, ry * 2, roughOpts(false, false)));
      } else {
        group.appendChild(
          svgEl("ellipse", {
            cx: c.x,
            cy: c.y,
            rx,
            ry,
            fill: "none",
            stroke,
            "stroke-width": strokeWidth,
          })
        );
      }
      if (this.interactive) {
        group.appendChild(
          svgEl("ellipse", {
            cx: c.x,
            cy: c.y,
            rx,
            ry,
            fill: g.fill || Math.max(rx, ry) <= 24 ? "transparent" : "none",
            stroke: "transparent",
            "stroke-width": hitStrokeWidth,
            "data-hit-area": "true",
          })
        );
      }
    } else if (g.kind === "arc") {
      // Sample arc into smooth polyline in world coords (respecting y-up CCW)
      const steps = 28;
      const pts: Vec2[] = [];
      for (let i = 0; i <= steps; i++) {
        const a = g.startAngle + ((g.endAngle - g.startAngle) * i) / steps;
        pts.push(
          tf.toScreen({
            x: g.center.x + Math.cos(a) * g.r,
            y: g.center.y + Math.sin(a) * g.r,
          })
        );
      }
      pts.forEach((p) => track(p));
      const d = pts
        .map((p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(" ");
      group.appendChild(
        svgEl("path", {
          d,
          fill: "none",
          stroke,
          "stroke-width": strokeWidth,
          "stroke-linecap": "round",
          "stroke-dasharray": g.dashed ? "8 5" : undefined,
        })
      );
      if (this.interactive) {
        group.appendChild(
          svgEl("path", {
            d,
            fill: "none",
            stroke: "transparent",
            "stroke-width": hitStrokeWidth,
            "stroke-linecap": "round",
            "data-hit-area": "true",
          })
        );
      }
    } else if (g.kind === "path") {
      // Raw SVG path in world coords: wrap with transform group
      const pathGroup = svgEl("g", {
        transform: `translate(${tf.originScreen.x.toFixed(1)}, ${tf.originScreen.y.toFixed(1)}) scale(${tf.scale.toFixed(3)}, ${(-tf.scale).toFixed(3)})`,
      });
      pathGroup.appendChild(
        svgEl("path", {
          d: g.d,
          fill: g.fill ? stroke : "none",
          "fill-opacity": g.fill ? 0.1 : undefined,
          stroke,
          "stroke-width": strokeWidth / tf.scale,
          "stroke-linecap": "round",
          "stroke-dasharray": g.dashed ? `${9 / tf.scale} ${6 / tf.scale}` : undefined,
        })
      );
      if (this.interactive) {
        pathGroup.appendChild(
          svgEl("path", {
            d: g.d,
            fill: g.fill ? "transparent" : "none",
            stroke: "transparent",
            "stroke-width": hitStrokeWidth / Math.max(0.001, tf.scale),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "data-hit-area": "true",
          })
        );
      }
      group.appendChild(pathGroup);
      const worldPts = extractPathWorldPoints(g.d);
      if (worldPts.length > 0) {
        worldPts.forEach((pt) => track(tf.toScreen(pt)));
      } else {
        track(tf.toScreen({ x: 0, y: 0 }), 40);
      }
    } else if (g.kind === "text") {
      const p = labelPosOverride ?? tf.toScreen(g.pos);
      const size = g.size ?? 22;
      const estW = estimateTextWidthPx(g.text, size);
      const anchor = g.anchor ?? "middle";
      const boxMinX =
        anchor === "start" ? p.x : anchor === "end" ? p.x - estW : p.x - estW / 2;
      const boxMaxX = boxMinX + estW;
      const boxMinY = p.y - size / 2;
      const boxMaxY = p.y + size / 2;
      track({ x: boxMinX, y: boxMinY });
      track({ x: boxMaxX, y: boxMaxY });
      if (this.interactive) {
        group.appendChild(
          svgEl("rect", {
            x: boxMinX - 4,
            y: boxMinY - 4,
            width: Math.max(24, estW + 8),
            height: Math.max(24, size + 8),
            rx: 4,
            fill: "transparent",
            "data-hit-area": "true",
          })
        );
      }
      const textEl = svgEl("text", {
        x: p.x,
        y: p.y,
        fill: stroke,
        stroke: this.theme.background,
        "stroke-width": 5,
        "stroke-linejoin": "round",
        "paint-order": "stroke fill",
        "font-family": this.theme.fonts.text,
        "font-size": size,
        "font-weight": this.theme.fonts.labelWeight,
        "font-style": "normal",
        "letter-spacing": "0",
        "text-anchor": anchor,
        "dominant-baseline": "central",
      });
      textEl.textContent = g.text;
      group.appendChild(textEl);
    } else if (g.kind === "latex") {
      const p = labelPosOverride ?? tf.toScreen(g.pos);
      const rendered = renderLatexToSvg(g.latex, (g.scale ?? 0.95) * this.theme.fonts.latexScale);
      const x = p.x - rendered.widthPx / 2;
      const y = p.y - rendered.heightPx / 2;
      track({ x, y });
      track({ x: x + rendered.widthPx, y: y + rendered.heightPx });
      if (this.interactive) {
        group.appendChild(
          svgEl("rect", {
            x: x - 4,
            y: y - 4,
            width: Math.max(24, rendered.widthPx + 8),
            height: Math.max(24, rendered.heightPx + 8),
            rx: 4,
            fill: "transparent",
            "data-hit-area": "true",
          })
        );
      }

      const inner = svgEl("svg", {
        x,
        y,
        width: rendered.widthPx,
        height: rendered.heightPx,
        viewBox: rendered.viewBox,
        overflow: "visible",
      });
      inner.style.color = stroke;
      inner.style.fontFamily = this.theme.fonts.text;
      inner.style.fontWeight = String(this.theme.fonts.textWeight);
      inner.innerHTML = rendered.innerSvg;
      group.appendChild(inner);
    }

    return {
      group,
      bbox: { minX, minY, maxX, maxY },
    };
  }

  renderObjects(
    objects: Map<string, ResolvedObject>,
    order: string[],
    tf: WorldTransform,
    targetLayer: SVGGElement = this.figureWorldLayer,
    onObjectClick?: (id: string) => void
  ): Map<string, RenderedObjectNodes> {
    // 1. Collect obstacle segments and label candidates for anti-overlap placement
    const obstacleSegments: [Vec2, Vec2][] = [];
    const labelCandidates: LabelCandidate[] = [];

    for (const id of order) {
      const obj = objects.get(id);
      if (!obj) continue;
      for (const part of obj.parts) {
        const g = part.geometry;
        if (g.kind === "line") {
          obstacleSegments.push([tf.toScreen(g.from), tf.toScreen(g.to)]);
        } else if (g.kind === "polyline") {
          for (let i = 0; i < g.points.length - 1; i++) {
            obstacleSegments.push([tf.toScreen(g.points[i]), tf.toScreen(g.points[i + 1])]);
          }
          if (g.closed && g.points.length >= 3) {
            obstacleSegments.push([
              tf.toScreen(g.points[g.points.length - 1]),
              tf.toScreen(g.points[0]),
            ]);
          }
        } else if ((g.kind === "latex" || g.kind === "text") && g.avoidOverlap) {
          const anchorScreen = tf.toScreen(g.pos);
          if (g.kind === "latex") {
            const r = renderLatexToSvg(g.latex, (g.scale ?? 0.95) * this.theme.fonts.latexScale);
            labelCandidates.push({
              id: `${id}:${part.name}`,
              anchorScreen,
              width: r.widthPx,
              height: r.heightPx,
            });
          } else {
            const sz = g.size ?? 22;
            labelCandidates.push({
              id: `${id}:${part.name}`,
              anchorScreen,
              width: estimateTextWidthPx(g.text, sz),
              height: sz * 1.25,
            });
          }
        }
      }
    }

    const placedLabels = placeLabels(labelCandidates, obstacleSegments, tf.region);
    const rendered = new Map<string, RenderedObjectNodes>();

    for (const id of order) {
      const obj = objects.get(id);
      if (!obj) continue;
      const root = svgEl("g", {
        "data-object-id": id,
        "data-object-type": obj.type,
        class: "pt-object",
      });
      root.style.opacity = "0";
      root.style.visibility = "hidden";
      if (this.interactive && onObjectClick) {
        root.style.cursor = "pointer";
        root.addEventListener("click", (e) => {
          e.stopPropagation();
          onObjectClick(id);
        });
      }

      const focusWrap = svgEl("g", { class: "pt-focus-wrap" });
      root.appendChild(focusWrap);

      const partNodes = new Map<string, SVGGElement>();
      let minX = Infinity,
        minY = Infinity,
        maxX = -Infinity,
        maxY = -Infinity;

      for (const part of obj.parts) {
        const placed = placedLabels.get(`${id}:${part.name}`);
        const { group, bbox } = this.renderPart(
          id,
          part,
          tf,
          placed ? { x: placed.x, y: placed.y } : undefined
        );
        partNodes.set(part.name, group);
        focusWrap.appendChild(group);
        if (Number.isFinite(bbox.minX)) {
          minX = Math.min(minX, bbox.minX);
          minY = Math.min(minY, bbox.minY);
          maxX = Math.max(maxX, bbox.maxX);
          maxY = Math.max(maxY, bbox.maxY);
        }
      }

      targetLayer.appendChild(root);
      rendered.set(id, {
        id,
        root,
        focusWrap,
        partNodes,
        screenBBox: { minX, minY, maxX, maxY },
      });
    }

    return rendered;
  }

  /** Re-render a single object in place (used during physics `animate` frames) */
  updateObjectInPlace(
    existing: RenderedObjectNodes,
    obj: ResolvedObject,
    tf: WorldTransform
  ): void {
    const keepOpacity = existing.root.style.opacity;
    const keepVisibility = existing.root.style.visibility;
    const keepFocusOpacity = existing.focusWrap.style.opacity;
    const prevPartStyles = new Map<string, { opacity: string; visibility: string }>();
    existing.partNodes.forEach((node, name) => {
      prevPartStyles.set(name, {
        opacity: node.style.opacity,
        visibility: node.style.visibility,
      });
    });

    existing.focusWrap.innerHTML = "";
    existing.partNodes.clear();

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;

    for (const part of obj.parts) {
      const { group, bbox } = this.renderPart(obj.id, part, tf);
      const prevStyle = prevPartStyles.get(part.name);
      if (prevStyle) {
        if (prevStyle.opacity) group.style.opacity = prevStyle.opacity;
        if (prevStyle.visibility) group.style.visibility = prevStyle.visibility;
      }
      existing.partNodes.set(part.name, group);
      existing.focusWrap.appendChild(group);
      if (Number.isFinite(bbox.minX)) {
        minX = Math.min(minX, bbox.minX);
        minY = Math.min(minY, bbox.minY);
        maxX = Math.max(maxX, bbox.maxX);
        maxY = Math.max(maxY, bbox.maxY);
      }
    }

    existing.screenBBox = { minX, minY, maxX, maxY };
    if (keepOpacity) existing.root.style.opacity = keepOpacity;
    if (keepVisibility) existing.root.style.visibility = keepVisibility;
    if (keepFocusOpacity) existing.focusWrap.style.opacity = keepFocusOpacity;
  }

  renderWriteItem(
    item: LaidOutWriteItem,
    color?: StyleColor,
    targetLayer: SVGGElement = this.derivationLayer,
    onObjectClick?: (id: string) => void
  ): RenderedWriteNodes {
    const clipId = `pt-clip-${++this.clipSeq}`;
    const clipPath = svgEl("clipPath", { id: clipId });
    const clipRect = svgEl("rect", {
      x: item.x - 6,
      y: item.y - 8,
      width: 0,
      height: item.height + 24,
    });
    clipPath.appendChild(clipRect);
    this.defs.appendChild(clipPath);

    const root = svgEl("g", {
      "data-write-id": item.id,
      "data-region": item.region,
      "data-page": item.page,
      class: "pt-write",
    });
    const focusWrap = svgEl("g", { class: "pt-focus-wrap" });
    const clipWrap = svgEl("g", { "clip-path": `url(#${clipId})` });
    focusWrap.appendChild(clipWrap);
    root.appendChild(focusWrap);

    if (this.interactive && onObjectClick) {
      root.style.cursor = "pointer";
      root.addEventListener("click", (e) => {
        e.stopPropagation();
        onObjectClick(item.id);
      });
      clipWrap.appendChild(
        svgEl("rect", {
          x: item.x - 4,
          y: item.y - 4,
          width: Math.max(24, item.width + 8),
          height: Math.max(24, item.height + 8),
          rx: 4,
          fill: "transparent",
          "data-hit-area": "true",
        })
      );
    }

    const fill = resolveColor(this.theme, color);

    if (item.latex) {
      const rendered = renderLatexToSvg(item.latex, item.scale * 1.15 * this.theme.fonts.latexScale);
      const inner = svgEl("svg", {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        viewBox: rendered.viewBox,
        overflow: "visible",
      });
      inner.style.color = fill;
      inner.style.fontFamily = this.theme.fonts.text;
      inner.style.fontWeight = String(this.theme.fonts.textWeight);
      inner.innerHTML = rendered.innerSvg;
      clipWrap.appendChild(inner);
    } else if (item.text) {
      const fontSize = (item.region === "title" ? 28 : 22) * item.scale;
      const lineHeight = fontSize * 1.45;
      const textEl = svgEl("text", {
        x: item.x,
        y: item.y + fontSize * 0.85,
        fill,
        "font-family": item.region === "title" ? this.theme.fonts.title : this.theme.fonts.text,
        "font-size": fontSize,
        "font-weight":
          item.region === "title" ? this.theme.fonts.titleWeight : this.theme.fonts.textWeight,
        "font-style": "normal",
        "dominant-baseline": "alphabetic",
        "letter-spacing": "0",
      });
      const lines = item.lines && item.lines.length > 0 ? item.lines : [item.text];
      if (lines.length === 1) {
        textEl.textContent = lines[0];
      } else {
        lines.forEach((line, idx) => {
          const tspan = svgEl("tspan", {
            x: item.x,
            dy: idx === 0 ? 0 : lineHeight,
          });
          tspan.textContent = line;
          textEl.appendChild(tspan);
        });
      }
      clipWrap.appendChild(textEl);
    }

    targetLayer.appendChild(root);

    return {
      id: item.id,
      region: item.region,
      page: item.page,
      root,
      focusWrap,
      clipRect,
      targetWidth: item.width + 24,
      screenBBox: {
        minX: item.x,
        minY: item.y,
        maxX: item.x + item.width,
        maxY: item.y + item.height,
      },
    };
  }

  private resolveAccentStroke(color?: StyleColor): string {
    if (color && color !== "highlight") return resolveColor(this.theme, color);
    return resolveColor(this.theme, "elastic");
  }

  /**
   * Non-occluding highlight rendered into `underlayLayer` (behind figures & text).
   * Large diagrams receive a clean dashed outline frame instead of a solid fill wash;
   * compact formulas/labels receive a subtle bottom-aligned highlighter band.
   */
  renderHighlightEffect(
    box: BBox,
    color?: StyleColor,
    layer: SVGGElement = this.underlayLayer
  ): SVGRectElement {
    const boxW = Math.max(24, box.maxX - box.minX);
    const boxH = Math.max(20, box.maxY - box.minY);
    const isLarge = boxH > 95 || boxW > 480;

    if (isLarge) {
      const stroke = this.resolveAccentStroke(color);
      const rect = svgEl("rect", {
        x: box.minX - 10,
        y: box.minY - 8,
        width: boxW + 20,
        height: boxH + 16,
        rx: 10,
        fill: "none",
        stroke,
        "stroke-width": 2.2,
        "stroke-dasharray": "9 6",
        "stroke-opacity": 0.78,
        filter: "url(#pt-glow-soft)",
        opacity: 0,
        class: "pt-effect-highlight",
        "data-highlight-mode": "outline",
        "data-target-width": boxW + 20,
      });
      layer.appendChild(rect);
      return rect;
    }

    const fill = color ? resolveColor(this.theme, color) : this.theme.palette.highlight;
    const bandH = Math.max(16, boxH * 0.68);
    const bandY = box.maxY - bandH + 4;
    const targetOpacity = color ? 0.22 : this.theme.name === "blackboard" ? 0.65 : 0.85;
    const rect = svgEl("rect", {
      x: box.minX - 6,
      y: bandY,
      width: 0,
      height: bandH,
      rx: 4,
      fill,
      opacity: targetOpacity,
      class: "pt-effect-highlight",
      "data-highlight-mode": "band",
      "data-target-width": Math.max(30, boxW + 12),
      "data-target-opacity": targetOpacity,
    });
    layer.appendChild(rect);
    return rect;
  }

  /**
   * Subtle non-filling luminous halo placed behind focused targets during `focus` spotlight.
   */
  renderFocusHalo(
    box: BBox,
    color?: StyleColor,
    layer: SVGGElement = this.underlayLayer
  ): SVGGElement {
    const stroke = this.resolveAccentStroke(color);
    const padX = 11;
    const padY = 8;
    const g = svgEl("g", { class: "pt-effect-focus-halo", opacity: 0 });
    g.appendChild(
      svgEl("rect", {
        x: box.minX - padX,
        y: box.minY - padY,
        width: Math.max(28, box.maxX - box.minX + padX * 2),
        height: Math.max(24, box.maxY - box.minY + padY * 2),
        rx: 10,
        fill: "none",
        stroke,
        "stroke-width": 1.8,
        "stroke-opacity": this.theme.name === "blackboard" ? 0.55 : 0.45,
        filter: "url(#pt-glow-soft)",
      })
    );
    layer.appendChild(g);
    return g;
  }

  /**
   * Transient native vector glow for `indicate`:
   * - For figure objects / sub-parts: clones the exact SVG stroke geometry with a glowing
   *   accent halo (zero bounding box).
   * - For formulas / text writes: renders a clean glowing outline halo around the expression.
   */
  renderIndicateEffect(
    box: BBox,
    sourceEl: SVGElement | null,
    color?: StyleColor,
    layer: SVGGElement = this.effectsLayer
  ): SVGGElement {
    const stroke = this.resolveAccentStroke(color);
    const g = svgEl("g", { class: "pt-effect-indicate", opacity: 0 });
    let clonedCount = 0;

    if (sourceEl) {
      const strokes = collectStrokeElements(sourceEl);
      for (const el of strokes) {
        if (typeof el.cloneNode !== "function") continue;
        const clone = el.cloneNode(false) as SVGGeometryElement;
        const origW = Number(el.getAttribute("stroke-width")) || this.theme.strokeWidth;
        clone.setAttribute("fill", "none");
        clone.setAttribute("stroke", stroke);
        clone.setAttribute("stroke-width", String(origW + 3.6));
        clone.setAttribute("stroke-opacity", "0.75");
        clone.setAttribute("stroke-linecap", "round");
        clone.setAttribute("stroke-linejoin", "round");
        clone.setAttribute("filter", "url(#pt-glow-soft)");
        clone.removeAttribute("stroke-dashoffset");
        clone.removeAttribute("id");
        if (clone.style) {
          clone.style.opacity = "";
          clone.style.visibility = "";
          clone.style.strokeDashoffset = "";
        }
        g.appendChild(clone);
        clonedCount += 1;
      }
    }

    if (clonedCount === 0) {
      const padX = 10;
      const padY = 6;
      g.appendChild(
        svgEl("rect", {
          x: box.minX - padX,
          y: box.minY - padY,
          width: Math.max(28, box.maxX - box.minX + padX * 2),
          height: Math.max(24, box.maxY - box.minY + padY * 2),
          rx: 8,
          fill: "none",
          stroke,
          "stroke-width": 2.4,
          "stroke-opacity": 0.85,
          filter: "url(#pt-glow-soft)",
        })
      );
    }

    layer.appendChild(g);
    return g;
  }

  /**
   * Permanent non-occluding chalkboard emphasis for 1-2 key conclusions per lesson:
   * - `box`: hand-drawn chalk frame (rough) or clean rounded frame (textbook), fill="none"
   * - `bar`: crisp vertical accent bar on the left side of a formula or takeaway
   * - `double-underline`: classic teacher double chalk underline
   */
  renderEmphasizeEffect(
    box: BBox,
    style: EmphasizeStyle = "box",
    color?: StyleColor,
    layer: SVGGElement = this.effectsLayer
  ): SVGGElement {
    const stroke = this.resolveAccentStroke(color);
    const g = svgEl("g", {
      class: "pt-effect-emphasize",
      "data-emphasize-style": style,
    });
    g.style.opacity = "0";

    if (style === "bar") {
      const x = box.minX - 12;
      const y1 = box.minY - 2;
      const y2 = box.maxY + 2;
      if (this.theme.rough) {
        g.appendChild(
          this.rc.line(x, y1, x, y2, {
            stroke,
            strokeWidth: 4.4,
            roughness: 0.7,
            seed: hashString(`emph-bar:${x}:${y1}`),
          })
        );
      } else {
        g.appendChild(
          svgEl("line", {
            x1: x,
            y1,
            x2: x,
            y2,
            stroke,
            "stroke-width": 4,
            "stroke-linecap": "round",
          })
        );
      }
    } else if (style === "double-underline") {
      const y1 = box.maxY + 5;
      const y2 = box.maxY + 11;
      const x1 = box.minX - 4;
      const x2 = box.maxX + 4;
      if (this.theme.rough) {
        g.appendChild(
          this.rc.line(x1, y1, x2, y1, {
            stroke,
            strokeWidth: 2.6,
            roughness: 0.95,
            seed: hashString(`emph-dul1:${x1}:${y1}`),
          })
        );
        g.appendChild(
          this.rc.line(x1 + 4, y2, x2 - 4, y2, {
            stroke,
            strokeWidth: 2.2,
            roughness: 0.95,
            seed: hashString(`emph-dul2:${x1}:${y2}`),
          })
        );
      } else {
        g.appendChild(
          svgEl("line", {
            x1,
            y1,
            x2,
            y2: y1,
            stroke,
            "stroke-width": 2.3,
            "stroke-linecap": "round",
          })
        );
        g.appendChild(
          svgEl("line", {
            x1: x1 + 4,
            y1: y2,
            x2: x2 - 4,
            y2,
            stroke,
            "stroke-width": 1.9,
            "stroke-linecap": "round",
          })
        );
      }
    } else {
      // "box"
      const padX = 12;
      const padY = 8;
      const x = box.minX - padX;
      const y = box.minY - padY;
      const w = Math.max(32, box.maxX - box.minX + padX * 2);
      const h = Math.max(26, box.maxY - box.minY + padY * 2);
      if (this.theme.rough) {
        g.appendChild(
          this.rc.rectangle(x, y, w, h, {
            stroke,
            strokeWidth: 2.6,
            roughness: 1.15,
            bowing: 1.1,
            seed: hashString(`emph-box:${x}:${y}:${w}:${h}`),
          })
        );
      } else {
        g.appendChild(
          svgEl("rect", {
            x,
            y,
            width: w,
            height: h,
            rx: 8,
            fill: "none",
            stroke,
            "stroke-width": 2.2,
          })
        );
      }
    }

    layer.appendChild(g);
    return g;
  }

  renderCircleEffect(box: BBox, color?: StyleColor, layer: SVGGElement = this.effectsLayer): SVGGElement {
    const stroke = resolveColor(this.theme, color ?? "gravity");
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2;
    const rx = Math.max(22, (box.maxX - box.minX) / 2 + 16);
    const ry = Math.max(18, (box.maxY - box.minY) / 2 + 12);
    const g = svgEl("g", { class: "pt-effect-circle" });
    g.style.opacity = "0";
    if (this.theme.rough) {
      g.appendChild(
        this.rc.ellipse(cx, cy, rx * 2, ry * 2, {
          stroke,
          strokeWidth: 2.8,
          roughness: 1.4,
          seed: hashString(`circle:${cx}:${cy}`),
        })
      );
    } else {
      g.appendChild(
        svgEl("ellipse", {
          cx,
          cy,
          rx,
          ry,
          fill: "none",
          stroke,
          "stroke-width": 2.4,
        })
      );
    }
    layer.appendChild(g);
    return g;
  }

  renderUnderlineEffect(box: BBox, color?: StyleColor, layer: SVGGElement = this.effectsLayer): SVGGElement {
    const stroke = resolveColor(this.theme, color ?? "gravity");
    const y = box.maxY + 6;
    const g = svgEl("g", { class: "pt-effect-underline" });
    g.style.opacity = "0";
    if (this.theme.rough) {
      g.appendChild(
        this.rc.line(box.minX - 4, y, box.maxX + 4, y, {
          stroke,
          strokeWidth: 3.0,
          roughness: 1.1,
          seed: hashString(`ul:${box.minX}:${y}`),
        })
      );
    } else {
      g.appendChild(
        svgEl("line", {
          x1: box.minX - 4,
          y1: y,
          x2: box.maxX + 4,
          y2: y,
          stroke,
          "stroke-width": 2.5,
          "stroke-linecap": "round",
        })
      );
    }
    layer.appendChild(g);
    return g;
  }

  renderAnnotateCallout(
    box: BBox,
    text: string | undefined,
    latex: string | undefined,
    side: "top" | "bottom" | "left" | "right" | "auto",
    color?: StyleColor,
    layer: SVGGElement = this.effectsLayer
  ): SVGGElement {
    const stroke = resolveColor(this.theme, color ?? "applied");
    const cx = (box.minX + box.maxX) / 2;
    const cy = (box.minY + box.maxY) / 2;
    const resolvedSide = side === "auto" ? "top" : side;
    const pos: Vec2 =
      resolvedSide === "top"
        ? { x: cx, y: box.minY - 26 }
        : resolvedSide === "bottom"
          ? { x: cx, y: box.maxY + 28 }
          : resolvedSide === "left"
            ? { x: box.minX - 42, y: cy }
            : { x: box.maxX + 42, y: cy };

    const g = svgEl("g", { class: "pt-annotate", opacity: 0 });
    if (latex) {
      const rendered = renderLatexToSvg(latex, 0.9 * this.theme.fonts.latexScale);
      const inner = svgEl("svg", {
        x: pos.x - rendered.widthPx / 2,
        y: pos.y - rendered.heightPx / 2,
        width: rendered.widthPx,
        height: rendered.heightPx,
        viewBox: rendered.viewBox,
        overflow: "visible",
      });
      inner.style.color = stroke;
      inner.style.fontFamily = this.theme.fonts.text;
      inner.style.fontWeight = String(this.theme.fonts.textWeight);
      inner.innerHTML = rendered.innerSvg;
      g.appendChild(inner);
    } else if (text) {
      const t = svgEl("text", {
        x: pos.x,
        y: pos.y,
        fill: stroke,
        "font-family": this.theme.fonts.text,
        "font-size": 20,
        "font-weight": this.theme.fonts.labelWeight,
        "font-style": "normal",
        "letter-spacing": "0",
        "text-anchor": "middle",
        "dominant-baseline": "central",
      });
      t.textContent = text;
      g.appendChild(t);
    }
    layer.appendChild(g);
    return g;
  }

  /** Collect unique text characters rendered in the board SVG for unicode-range font prefetch */
  collectRenderedText(): string {
    const chars = new Set<string>();
    this.svg.querySelectorAll("text").forEach((node) => {
      const content = node.textContent;
      if (!content) return;
      for (const ch of content) {
        if (!/\s/.test(ch)) chars.add(ch);
      }
    });
    return Array.from(chars).join("");
  }

  snapshotSvgString(): string {
    const raw = new XMLSerializer().serializeToString(this.svg);
    return scopeSvgIds(raw, `pt-snap-${++snapshotSeq}-`);
  }
}

let snapshotSeq = 0;

/**
 * Rewrites every local `id` and matching `url(#...)` / `href="#..."` reference
 * inside an inline SVG string with a unique prefix so multiple board snapshots
 * embedded in the same HTML document (e.g. teacher review or A4 PDF export)
 * never collide on `<clipPath id="pt-clip-*">` or `<pattern>` definitions.
 */
export function scopeSvgIds(svgString: string, prefix: string): string {
  const ids = new Set<string>();
  const idAttrRe = /\bid="([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = idAttrRe.exec(svgString)) !== null) {
    ids.add(match[1]);
  }
  if (ids.size === 0) return svgString;

  let out = svgString.replace(/\bid="([^"]+)"/g, (_m, id: string) => `id="${prefix}${id}"`);
  out = out.replace(
    /url\(\s*(?:&quot;|['"])?#([^)'"&;\s]+)(?:&quot;|['"])?\s*\)/g,
    (m, id: string) => (ids.has(id) ? `url(#${prefix}${id})` : m)
  );
  out = out.replace(/\b((?:xlink:)?href)="#([^"]+)"/g, (m, attr: string, id: string) =>
    ids.has(id) ? `${attr}="#${prefix}${id}"` : m
  );
  return out;
}

/** Collect all drawable stroke geometry elements inside an SVG container */
export function collectStrokeElements(root: SVGElement): SVGGeometryElement[] {
  const result: SVGGeometryElement[] = [];
  const candidates = root.querySelectorAll("path, line, polyline, polygon, circle, ellipse");
  candidates.forEach((el) => {
    if (el.getAttribute("data-fill-only") === "true") return;
    if (el.getAttribute("data-hit-area") === "true") return;
    // Skip MathJax glyph paths inside nested <svg>
    if (el.closest("svg") !== root.ownerSVGElement) return;
    if (typeof (el as SVGGeometryElement).getTotalLength === "function") {
      result.push(el as SVGGeometryElement);
    }
  });
  return result;
}
