import { z } from "zod";
import type { Grade, PluginValidationHooks, ValidationIssue, Lesson } from "@chalkai-physics/dsl";
import type { FigurePlugin } from "./types.js";
import { solveScene } from "./scene.js";

function describeZodType(schema: z.ZodTypeAny): string {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault) {
    return describeZodType(schema._def.innerType);
  }
  if (schema instanceof z.ZodString) return "string";
  if (schema instanceof z.ZodNumber) return "number";
  if (schema instanceof z.ZodBoolean) return "boolean";
  if (schema instanceof z.ZodEnum) return schema._def.values.map((v: string) => `"${v}"`).join(" | ");
  if (schema instanceof z.ZodLiteral) return JSON.stringify(schema._def.value);
  if (schema instanceof z.ZodArray) return `${describeZodType(schema._def.type)}[]`;
  if (schema instanceof z.ZodUnion) {
    return schema._def.options.map((o: z.ZodTypeAny) => describeZodType(o)).join(" | ");
  }
  if (schema instanceof z.ZodObject) return "object";
  return "any";
}

function extractParamRows(schema: z.ZodTypeAny): { name: string; type: string; required: boolean; desc: string }[] {
  let inner = schema;
  if (inner instanceof z.ZodEffects) inner = inner._def.schema;
  if (!(inner instanceof z.ZodObject)) return [];
  const shape = inner.shape as Record<string, z.ZodTypeAny>;
  return Object.entries(shape).map(([name, field]) => {
    const optional = field instanceof z.ZodOptional || field instanceof z.ZodDefault;
    const desc = field.description ?? (optional ? field._def.innerType?.description : undefined) ?? "";
    return {
      name,
      type: describeZodType(field),
      required: !optional,
      desc,
    };
  });
}

export class FigureRegistry {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private plugins = new Map<string, FigurePlugin<any, any>>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  register(plugins: FigurePlugin<any, any>[]): this {
    for (const plugin of plugins) {
      this.plugins.set(plugin.type, plugin);
    }
    return this;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  get(type: string): FigurePlugin<any, any> | undefined {
    return this.plugins.get(type);
  }

  has(type: string): boolean {
    return this.plugins.has(type);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  list(filter?: { packs?: string[]; grade?: Grade }): FigurePlugin<any, any>[] {
    const all = Array.from(this.plugins.values());
    return all.filter((p) => {
      if (filter?.packs && !filter.packs.includes(p.pack)) return false;
      if (filter?.grade && !p.grade.includes(filter.grade)) return false;
      return true;
    });
  }

  promptDoc(filter?: { packs?: string[]; grade?: Grade }): string {
    const plugins = this.list(filter);
    const lines: string[] = ["# 可用物理图元清单", ""];
    for (const p of plugins) {
      lines.push(`## \`${p.type}\` — ${p.doc.summary}`);
      const rows = extractParamRows(p.params);
      if (rows.length > 0) {
        lines.push("参数：");
        for (const r of rows) {
          lines.push(`- \`${r.name}\` (${r.type}${r.required ? ", 必填" : ", 可选"}): ${r.desc}`);
        }
      }
      const anchorEntries = Object.entries(p.doc.anchors);
      if (anchorEntries.length > 0) {
        lines.push(`锚点：${anchorEntries.map(([k, v]) => `\`${k}\`(${v})`).join("、")}`);
      }
      lines.push(`示例：\`${JSON.stringify(p.doc.example)}\``);
      if (p.doc.notes) {
        lines.push(`注意：${p.doc.notes}`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  createValidationHooks(): PluginValidationHooks {
    return {
      hasType: (type) => this.has(type),
      validateParams: (type, params) => {
        const plugin = this.get(type);
        if (!plugin) return [`Unknown plugin "${type}"`];
        const res = plugin.params.safeParse(params);
        if (res.success) return [];
        return res.error.issues.map((i) => `${i.path.join(".") || "params"}: ${i.message}`);
      },
      getGrades: (type) => this.get(type)?.grade,
      validateScene: (lesson: Lesson): ValidationIssue[] => {
        const solved = solveScene(lesson, this);
        return solved.errors.map((e) => ({
          severity: "error" as const,
          path: e.objectId ? `object:${e.objectId}` : "scene",
          message: e.message,
        }));
      },
    };
  }
}
