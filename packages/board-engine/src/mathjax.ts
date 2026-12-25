import { mathjax } from "mathjax-full/js/mathjax.js";
import { TeX } from "mathjax-full/js/input/tex.js";
import { SVG } from "mathjax-full/js/output/svg.js";
import { liteAdaptor } from "mathjax-full/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "mathjax-full/js/handlers/html.js";
import { AllPackages } from "mathjax-full/js/input/tex/AllPackages.js";

export interface RenderedLatex {
  svgString: string;
  innerSvg: string;
  viewBox: string;
  widthPx: number;
  heightPx: number;
}

let htmlDoc: ReturnType<typeof mathjax.document> | null = null;
let adaptorInstance: ReturnType<typeof liteAdaptor> | null = null;

function ensureMathJax() {
  if (!htmlDoc || !adaptorInstance) {
    adaptorInstance = liteAdaptor();
    RegisterHTMLHandler(adaptorInstance);
    const tex = new TeX({ packages: AllPackages });
    // Keep standard math glyphs as vector <path> outlines, while letting CJK/unknown
    // characters inside \text{...} inherit the board theme's bundled webfont instead
    // of falling back to OS-specific generic "serif".
    const svg = new SVG({
      fontCache: "none",
      mtextInheritFont: false,
      merrorInheritFont: false,
      unknownFamily: "inherit",
    });
    htmlDoc = mathjax.document("", { InputJax: tex, OutputJax: svg });
  }
  return { doc: htmlDoc, adaptor: adaptorInstance };
}

const latexCache = new Map<string, RenderedLatex>();

const PX_PER_EX = 11.2;

function parseEx(val: string | undefined, fallback: number): number {
  if (!val) return fallback;
  const num = parseFloat(val.replace("ex", ""));
  return Number.isFinite(num) ? num * PX_PER_EX : fallback;
}

export function renderLatexToSvg(latex: string, scale = 1): RenderedLatex {
  const key = `${latex}@@${scale.toFixed(2)}`;
  const cached = latexCache.get(key);
  if (cached) return cached;

  try {
    const { doc, adaptor } = ensureMathJax();
    const node = doc.convert(latex, { display: true });
    const outer = adaptor.innerHTML(node);
    const vbMatch = outer.match(/viewBox="([^"]+)"/);
    const wMatch = outer.match(/width="([^"]+)"/);
    const hMatch = outer.match(/height="([^"]+)"/);

    const viewBox = vbMatch ? vbMatch[1] : "0 0 100 40";
    const widthPx = Math.max(12, parseEx(wMatch?.[1], 40) * scale);
    const heightPx = Math.max(14, parseEx(hMatch?.[1], 24) * scale);

    const innerMatch = outer.match(/<svg[^>]*>([\s\S]*?)<\/svg>/);
    const innerSvg = innerMatch ? innerMatch[1] : outer;

    const result: RenderedLatex = {
      svgString: outer,
      innerSvg,
      viewBox,
      widthPx,
      heightPx,
    };
    latexCache.set(key, result);
    return result;
  } catch {
    const fallbackWidth = Math.max(40, latex.length * 10 * scale);
    const fallbackHeight = 24 * scale;
    const escaped = latex.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const innerSvg = `<text x="0" y="18" font-size="18" font-family="inherit">${escaped}</text>`;
    return {
      svgString: `<svg viewBox="0 0 ${fallbackWidth} ${fallbackHeight}">${innerSvg}</svg>`,
      innerSvg,
      viewBox: `0 0 ${fallbackWidth} ${fallbackHeight}`,
      widthPx: fallbackWidth,
      heightPx: fallbackHeight,
    };
  }
}
