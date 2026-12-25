import {
  STUDENT_LEVEL_META,
  StudentLevelSchema,
  type StudentLevel,
} from "@chalkai-physics/dsl";

export const STUDENT_LEVEL_STORAGE_KEY = "pt_student_level";

export const STUDENT_LEVEL_ORDER: StudentLevel[] = ["basic", "standard", "advanced"];

export const STUDENT_LEVEL_OPTIONS = STUDENT_LEVEL_ORDER.map((value) => ({
  value,
  ...STUDENT_LEVEL_META[value],
}));

export function getStudentLevelMeta(level?: StudentLevel | null) {
  return STUDENT_LEVEL_META[level ?? "standard"];
}

export function loadSavedStudentLevel(): StudentLevel {
  if (typeof window === "undefined") return "standard";
  try {
    const raw = window.localStorage.getItem(STUDENT_LEVEL_STORAGE_KEY);
    const parsed = StudentLevelSchema.safeParse(raw);
    return parsed.success ? parsed.data : "standard";
  } catch {
    return "standard";
  }
}

export function saveStudentLevel(level: StudentLevel): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STUDENT_LEVEL_STORAGE_KEY, level);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

export function studentLevelBadgeClass(level: StudentLevel, dark = false): string {
  if (dark) {
    if (level === "basic") return "border-emerald-500/40 bg-emerald-500/15 text-emerald-300";
    if (level === "advanced") return "border-amber-500/40 bg-amber-500/15 text-amber-300";
    return "border-blue-500/40 bg-blue-500/15 text-blue-300";
  }
  if (level === "basic") return "border-emerald-200 bg-emerald-50 text-emerald-800";
  if (level === "advanced") return "border-amber-200 bg-amber-50 text-amber-800";
  return "border-blue-200 bg-blue-50 text-blue-700";
}

export function studentLevelActiveBtnClass(level: StudentLevel): string {
  if (level === "basic") return "bg-[#1f6f54] text-white";
  if (level === "advanced") return "bg-[#9a5b13] text-white";
  return "bg-[#1b4d7e] text-white";
}
