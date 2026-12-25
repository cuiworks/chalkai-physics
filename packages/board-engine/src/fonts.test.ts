import { describe, expect, it } from "vitest";
import {
  BOARD_FONT_FAMILIES,
  ensureBoardFontsLoaded,
  renderLatexToSvg,
  THEMES,
  type ThemeName,
} from "./index.js";

const BUNDLED_PRIMARY_FAMILIES = new Set<string>(Object.values(BOARD_FONT_FAMILIES));
const OS_ONLY_FONTS = [
  "Kaiti SC",
  "STKaiti",
  "Songti SC",
  "STSong",
  "PingFang SC",
  "Microsoft YaHei",
  "Hiragino Sans GB",
];
const BUNDLED_WEIGHTS = new Set([400, 700]);

describe("board-engine cross-device font consistency", () => {
  it("uses bundled self-hosted webfonts as primary family for every theme without OS-only fonts", () => {
    for (const name of Object.keys(THEMES) as ThemeName[]) {
      const theme = THEMES[name];
      const textPrimary = theme.fonts.text.split(",")[0].trim();
      const titlePrimary = theme.fonts.title.split(",")[0].trim();

      expect(BUNDLED_PRIMARY_FAMILIES.has(textPrimary)).toBe(true);
      expect(BUNDLED_PRIMARY_FAMILIES.has(titlePrimary)).toBe(true);

      for (const osFont of OS_ONLY_FONTS) {
        expect(theme.fonts.text).not.toContain(osFont);
        expect(theme.fonts.title).not.toContain(osFont);
      }
    }
  });

  it("only references exact bundled weights (400 / 700) to avoid cross-OS faux bolding", () => {
    for (const name of Object.keys(THEMES) as ThemeName[]) {
      const { textWeight, labelWeight, titleWeight } = THEMES[name].fonts;
      expect(BUNDLED_WEIGHTS.has(textWeight)).toBe(true);
      expect(BUNDLED_WEIGHTS.has(labelWeight)).toBe(true);
      expect(BUNDLED_WEIGHTS.has(titleWeight)).toBe(true);
    }
  });

  it("lets CJK glyphs inside MathJax \\text{...} inherit the board webfont instead of system serif", () => {
    const rendered = renderLatexToSvg("F_{\\text{合}} = ma, \\text{已知：光滑水平面}");
    expect(rendered.innerSvg).toContain('font-family="inherit"');
    expect(rendered.innerSvg).not.toContain('font-family="serif"');
    // Standard math symbols remain device-independent vector <path> outlines
    expect(rendered.innerSvg).toContain("<path");
  });

  it("resolves ensureBoardFontsLoaded safely in non-DOM environments", async () => {
    await expect(ensureBoardFontsLoaded("whiteboard", "受力分析")).resolves.toBeUndefined();
    await expect(ensureBoardFontsLoaded("textbook", "牛顿第二定律")).resolves.toBeUndefined();
  });
});
