import type { ThemeName } from "@chalkai-physics/board-engine";

const VALID_THEMES: ThemeName[] = ["whiteboard", "blackboard", "textbook"];

function parseTheme(raw?: string): ThemeName | null {
  const v = (raw ?? "").trim().toLowerCase();
  if (VALID_THEMES.includes(v as ThemeName)) {
    return v as ThemeName;
  }
  return null;
}

/**
 * When `BOARD_THEME` (in root `.env`) is set to `whiteboard | blackboard | textbook`,
 * the board theme is locked globally and theme switcher buttons are hidden in UI.
 */
export const LOCKED_BOARD_THEME: ThemeName | null = parseTheme(process.env.NEXT_PUBLIC_BOARD_THEME);

export const INITIAL_BOARD_THEME: ThemeName =
  LOCKED_BOARD_THEME ?? parseTheme(process.env.NEXT_PUBLIC_DEFAULT_THEME) ?? "whiteboard";

export const ALLOW_THEME_SWITCH: boolean = LOCKED_BOARD_THEME === null;
