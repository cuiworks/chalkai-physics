import { LessonSchema, type Grade, type Lesson, type Step } from "./types.js";
import { parseCues } from "./cues.js";

export interface ValidationIssue {
  severity: "error" | "warning";
  path: string;
  message: string;
}

export interface PluginValidationHooks {
  hasType(type: string): boolean;
  validateParams(type: string, params: Record<string, unknown>): string[];
  getGrades(type: string): Grade[] | undefined;
  validateScene?(lesson: Lesson): ValidationIssue[];
}

export interface ValidationResult {
  valid: boolean;
  lesson?: Lesson;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

function rootTargetId(ref: string): string {
  return ref.split(".")[0];
}

export function validateStep(
  step: Step,
  stepIndex: number,
  knownObjects: Map<string, string>,
  grade: Grade,
  hooks?: PluginValidationHooks
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const prefix = `steps[${stepIndex}]`;
  const parsed = parseCues(step.say);

  for (const dup of parsed.duplicates) {
    issues.push({
      severity: "error",
      path: `${prefix}.say`,
      message: `Duplicate cue "[[${dup}]]" in step "${step.id}"`,
    });
  }

  const cueSet = new Set(parsed.cues.map((c) => c.id));
  const usedCues = new Set<string>();

  step.actions.forEach((action, ai) => {
    const aPath = `${prefix}.actions[${ai}]`;

    if (action.cue) {
      if (!cueSet.has(action.cue)) {
        issues.push({
          severity: "error",
          path: `${aPath}.cue`,
          message: `Action references cue "${action.cue}" which does not exist in step "${step.id}" say text`,
        });
      } else {
        usedCues.add(action.cue);
      }
    }

    if (action.op === "create") {
      if (knownObjects.has(action.id)) {
        issues.push({
          severity: "warning",
          path: `${aPath}.id`,
          message: `Object id "${action.id}" was already created earlier`,
        });
      }
      if (hooks) {
        if (!hooks.hasType(action.type)) {
          issues.push({
            severity: "error",
            path: `${aPath}.type`,
            message: `Unknown figure plugin type "${action.type}"`,
          });
        } else {
          const paramErrors = hooks.validateParams(action.type, action.params);
          for (const err of paramErrors) {
            issues.push({ severity: "error", path: `${aPath}.params`, message: err });
          }
          const grades = hooks.getGrades(action.type);
          if (grades && !grades.includes(grade)) {
            issues.push({
              severity: "warning",
              path: `${aPath}.type`,
              message: `Plugin "${action.type}" is normally for [${grades.join(", ")}], not "${grade}"`,
            });
          }
        }
      }
      knownObjects.set(action.id, action.type);
    } else if (action.op === "write") {
      if (!action.latex && !action.text) {
        issues.push({
          severity: "error",
          path: aPath,
          message: `write action "${action.id}" must specify either latex or text`,
        });
      }
      knownObjects.set(action.id, "board.write");
    } else if (action.op === "focus") {
      action.targets.forEach((t, ti) => {
        const rootId = rootTargetId(t);
        if (!knownObjects.has(rootId)) {
          issues.push({
            severity: "error",
            path: `${aPath}.targets[${ti}]`,
            message: `Focus target "${t}" (object "${rootId}") has not been created yet`,
          });
        }
      });
    } else if (
      action.op === "draw" ||
      action.op === "highlight" ||
      action.op === "indicate" ||
      action.op === "emphasize" ||
      action.op === "circle" ||
      action.op === "underline" ||
      action.op === "annotate" ||
      action.op === "update" ||
      action.op === "animate" ||
      action.op === "erase"
    ) {
      const rootId = rootTargetId(action.target);
      if (!knownObjects.has(rootId)) {
        issues.push({
          severity: "error",
          path: `${aPath}.target`,
          message: `Target "${action.target}" (object "${rootId}") has not been created yet`,
        });
      }
      if (action.op === "annotate" && action.id) {
        knownObjects.set(action.id, "board.annotate");
      }
    } else if (action.op === "camera" && action.focus) {
      const rootId = rootTargetId(action.focus);
      if (!knownObjects.has(rootId)) {
        issues.push({
          severity: "error",
          path: `${aPath}.focus`,
          message: `Camera focus "${action.focus}" has not been created yet`,
        });
      }
    }
  });

  for (const c of parsed.cues) {
    if (!usedCues.has(c.id)) {
      issues.push({
        severity: "warning",
        path: `${prefix}.say`,
        message: `Cue "[[${c.id}]]" in step "${step.id}" is never referenced by any action`,
      });
    }
  }

  return issues;
}

export function validateLesson(input: unknown, hooks?: PluginValidationHooks): ValidationResult {
  const parsed = LessonSchema.safeParse(input);
  if (!parsed.success) {
    const errors: ValidationIssue[] = parsed.error.issues.map((i) => ({
      severity: "error",
      path: i.path.join("."),
      message: i.message,
    }));
    return { valid: false, errors, warnings: [] };
  }

  const lesson = parsed.data;
  const allIssues: ValidationIssue[] = [];
  const knownObjects = new Map<string, string>();
  const stepIds = new Set<string>();

  lesson.steps.forEach((step, idx) => {
    if (stepIds.has(step.id)) {
      allIssues.push({
        severity: "error",
        path: `steps[${idx}].id`,
        message: `Duplicate step id "${step.id}"`,
      });
    }
    stepIds.add(step.id);
    allIssues.push(...validateStep(step, idx, knownObjects, lesson.meta.grade, hooks));
  });

  if (hooks?.validateScene) {
    allIssues.push(...hooks.validateScene(lesson));
  }

  const errors = allIssues.filter((i) => i.severity === "error");
  const warnings = allIssues.filter((i) => i.severity === "warning");

  return {
    valid: errors.length === 0,
    lesson,
    errors,
    warnings,
  };
}
