import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { z } from "zod";

export type LlmRole = "solver" | "lecturer" | "qa" | "vision";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  models: Record<LlmRole, string>;
  thinkingLevels: Partial<Record<LlmRole, ThinkingLevel>>;
  overrides: Partial<Record<LlmRole, { apiKey?: string; baseUrl?: string }>>;
  structuredOutput: "json_schema" | "json_object";
  temperature?: number;
  timeoutMs: number;
}

export function parseThinkingLevel(raw?: string): ThinkingLevel | undefined {
  const val = raw?.trim().toLowerCase();
  if (!val || val === "default" || val === "auto") return undefined;
  if (val === "off" || val === "none" || val === "disabled" || val === "false" || val === "0") {
    return "off";
  }
  if (val === "minimal" || val === "low" || val === "medium" || val === "high") {
    return val;
  }
  return undefined;
}

const DASHSCOPE_THINKING_BUDGET: Record<Exclude<ThinkingLevel, "off">, number> = {
  minimal: 512,
  low: 1024,
  medium: 4096,
  high: 16384,
};

/**
 * Maps a unified ThinkingLevel into provider-specific OpenAI-compatible request fields:
 * - DashScope / Qwen: `enable_thinking` + `thinking_budget`
 * - Volcengine Ark: `thinking: { type }` + `reasoning_effort`
 * - Standard OpenAI-compatible gateways: `reasoning_effort`
 */
export function buildThinkingParams(
  level: ThinkingLevel | undefined,
  baseUrl: string,
  model: string
): Record<string, unknown> {
  if (!level) return {};
  const lowerUrl = baseUrl.toLowerCase();
  const lowerModel = model.toLowerCase();

  if (lowerUrl.includes("dashscope.aliyuncs.com") || lowerModel.startsWith("qwen")) {
    if (level === "off") {
      return { enable_thinking: false };
    }
    return {
      enable_thinking: true,
      thinking_budget: DASHSCOPE_THINKING_BUDGET[level],
    };
  }

  if (lowerUrl.includes("volces.com") || lowerUrl.includes("volcengine")) {
    if (level === "off") {
      return { thinking: { type: "disabled" } };
    }
    return {
      thinking: { type: "enabled" },
      reasoning_effort: level,
    };
  }

  if (level === "off") {
    return { reasoning_effort: "none" };
  }
  return { reasoning_effort: level };
}

function resolveRoleThinking(
  roleEnv: string | undefined,
  globalLevel: ThinkingLevel | undefined
): ThinkingLevel | undefined {
  if (roleEnv !== undefined && roleEnv.trim() !== "") {
    return parseThinkingLevel(roleEnv);
  }
  return globalLevel;
}

export function loadLlmConfig(env: NodeJS.ProcessEnv = process.env): LlmConfig {
  const defaultModel = env.LLM_MODEL_LECTURER?.trim() || env.LLM_MODEL_SOLVER?.trim() || "gpt-4o-mini";
  const structuredRaw = env.LLM_STRUCTURED_OUTPUT ?? "json_object";
  const tempRaw = env.LLM_TEMPERATURE?.trim();
  const parsedTemp = tempRaw ? Number(tempRaw) : undefined;
  const globalThinking = parseThinkingLevel(env.LLM_THINKING_LEVEL);
  const lecturerThinking = resolveRoleThinking(env.LLM_THINKING_LEVEL_LECTURER, globalThinking);

  return {
    apiKey: (env.LLM_API_KEY ?? "").trim(),
    baseUrl: env.LLM_BASE_URL?.trim() || "https://api.openai.com/v1",
    models: {
      solver: env.LLM_MODEL_SOLVER?.trim() || defaultModel,
      lecturer: env.LLM_MODEL_LECTURER?.trim() || defaultModel,
      qa: env.LLM_MODEL_QA?.trim() || defaultModel,
      vision: env.LLM_MODEL_VISION?.trim() || env.LLM_MODEL_SOLVER?.trim() || defaultModel,
    },
    thinkingLevels: {
      solver: resolveRoleThinking(env.LLM_THINKING_LEVEL_SOLVER, globalThinking),
      lecturer: lecturerThinking,
      qa: resolveRoleThinking(env.LLM_THINKING_LEVEL_QA, lecturerThinking),
      vision: resolveRoleThinking(env.LLM_THINKING_LEVEL_VISION, globalThinking),
    },
    overrides: {
      solver:
        env.LLM_SOLVER_BASE_URL || env.LLM_SOLVER_API_KEY
          ? { baseUrl: env.LLM_SOLVER_BASE_URL, apiKey: env.LLM_SOLVER_API_KEY }
          : undefined,
      vision:
        env.LLM_VISION_BASE_URL || env.LLM_VISION_API_KEY
          ? { baseUrl: env.LLM_VISION_BASE_URL, apiKey: env.LLM_VISION_API_KEY }
          : undefined,
    },
    structuredOutput: structuredRaw === "json_schema" ? "json_schema" : "json_object",
    temperature: parsedTemp !== undefined && Number.isFinite(parsedTemp) ? parsedTemp : undefined,
    timeoutMs: Number(env.LLM_REQUEST_TIMEOUT_MS ?? 120000),
  };
}

export interface JsonSchemaSpec {
  name: string;
  schema: Record<string, unknown>;
}

export interface LlmCallUsage {
  role: LlmRole;
  model: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
}

export type LlmUsageCallback = (usage: LlmCallUsage) => void;

export interface LlmClient {
  isConfigured(): boolean;
  completeJson<S extends z.ZodTypeAny>(
    role: LlmRole,
    messages: ChatCompletionMessageParam[],
    zodSchema: S,
    jsonSchemaSpec?: JsonSchemaSpec,
    signal?: AbortSignal,
    onUsage?: LlmUsageCallback
  ): Promise<z.output<S>>;
  streamText(
    role: LlmRole,
    messages: ChatCompletionMessageParam[],
    signal?: AbortSignal,
    onUsage?: LlmUsageCallback
  ): AsyncIterable<string>;
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^```(?:json|ndjson)?\s*\n?([\s\S]*?)\n?```$/i);
  return match ? match[1].trim() : trimmed;
}

function extractUsageNumbers(usage: unknown): {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
} {
  const u = usage as
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      }
    | null
    | undefined;
  const promptTokens = typeof u?.prompt_tokens === "number" ? u.prompt_tokens : 0;
  const completionTokens = typeof u?.completion_tokens === "number" ? u.completion_tokens : 0;
  const totalTokens =
    typeof u?.total_tokens === "number" ? u.total_tokens : promptTokens + completionTokens;
  const reasoning = u?.completion_tokens_details?.reasoning_tokens;
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens: typeof reasoning === "number" && reasoning > 0 ? reasoning : undefined,
  };
}

export class OpenAiLlmClient implements LlmClient {
  readonly config: LlmConfig;
  private clients = new Map<string, OpenAI>();

  constructor(config?: Partial<LlmConfig>) {
    const base = loadLlmConfig();
    this.config = {
      ...base,
      ...config,
      models: { ...base.models, ...(config?.models ?? {}) },
      thinkingLevels: { ...base.thinkingLevels, ...(config?.thinkingLevels ?? {}) },
      overrides: { ...base.overrides, ...(config?.overrides ?? {}) },
    };
  }

  isConfigured(): boolean {
    return this.config.apiKey.length > 0 || Boolean(this.config.overrides.solver?.apiKey);
  }

  private getBaseUrl(role: LlmRole): string {
    return this.config.overrides[role]?.baseUrl || this.config.baseUrl;
  }

  private getThinkingParams(role: LlmRole): Record<string, unknown> {
    return buildThinkingParams(
      this.config.thinkingLevels[role],
      this.getBaseUrl(role),
      this.config.models[role]
    );
  }

  private getClient(role: LlmRole): OpenAI {
    const ov = this.config.overrides[role];
    const apiKey = ov?.apiKey || this.config.apiKey;
    const baseURL = this.getBaseUrl(role);
    const key = `${baseURL}@@${apiKey.slice(0, 8)}`;
    let client = this.clients.get(key);
    if (!client) {
      client = new OpenAI({
        apiKey,
        baseURL,
        timeout: this.config.timeoutMs,
        maxRetries: 2,
      });
      this.clients.set(key, client);
    }
    return client;
  }

  async completeJson<S extends z.ZodTypeAny>(
    role: LlmRole,
    messages: ChatCompletionMessageParam[],
    zodSchema: S,
    jsonSchemaSpec?: JsonSchemaSpec,
    signal?: AbortSignal,
    onUsage?: LlmUsageCallback
  ): Promise<z.output<S>> {
    const client = this.getClient(role);
    const model = this.config.models[role];
    const thinkingParams = this.getThinkingParams(role);
    const hasThinking = Object.keys(thinkingParams).length > 0;
    const t0 = Date.now();
    let capturedUsage: unknown;

    const callOnce = async (
      mode: "json_schema" | "json_object" | "none",
      includeThinking: boolean
    ): Promise<string> => {
      const response_format =
        mode === "json_schema" && jsonSchemaSpec
          ? ({
              type: "json_schema",
              json_schema: {
                name: jsonSchemaSpec.name,
                strict: false,
                schema: jsonSchemaSpec.schema,
              },
            } as const)
          : mode === "json_object"
            ? ({ type: "json_object" } as const)
            : undefined;

      const body = {
        model,
        messages,
        ...(this.config.temperature !== undefined ? { temperature: this.config.temperature } : {}),
        ...(response_format ? { response_format } : {}),
        ...(includeThinking ? thinkingParams : {}),
      } as Parameters<OpenAI["chat"]["completions"]["create"]>[0] & { stream?: false };

      const resp = await client.chat.completions.create(body, { signal });
      if (resp.usage) capturedUsage = resp.usage;
      return resp.choices[0]?.message?.content ?? "";
    };

    let raw: string;
    const initialMode =
      this.config.structuredOutput === "json_schema" && jsonSchemaSpec
        ? "json_schema"
        : "json_object";
    try {
      raw = await callOnce(initialMode, hasThinking);
    } catch {
      // Automatic fallback if provider rejects json_schema, json_object, or thinking params
      try {
        raw = await callOnce("json_object", hasThinking);
      } catch {
        try {
          raw = await callOnce("none", hasThinking);
        } catch (err) {
          if (!hasThinking) throw err;
          raw = await callOnce("none", false);
        }
      }
    }

    onUsage?.({
      role,
      model,
      durationMs: Date.now() - t0,
      ...extractUsageNumbers(capturedUsage),
    });

    const cleaned = stripCodeFence(raw);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(cleaned);
    } catch {
      // Try extracting first {...} block
      const start = cleaned.indexOf("{");
      const end = cleaned.lastIndexOf("}");
      if (start !== -1 && end > start) {
        parsedJson = JSON.parse(cleaned.slice(start, end + 1));
      } else {
        throw new Error(`LLM (${role}) returned non-JSON content: ${cleaned.slice(0, 200)}`);
      }
    }

    const validated = zodSchema.safeParse(parsedJson);
    if (!validated.success) {
      throw new Error(
        `LLM (${role}) JSON failed schema validation: ${validated.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`
      );
    }
    return validated.data;
  }

  async *streamText(
    role: LlmRole,
    messages: ChatCompletionMessageParam[],
    signal?: AbortSignal,
    onUsage?: LlmUsageCallback
  ): AsyncIterable<string> {
    const client = this.getClient(role);
    const model = this.config.models[role];
    const thinkingParams = this.getThinkingParams(role);
    const hasThinking = Object.keys(thinkingParams).length > 0;
    const t0 = Date.now();
    let capturedUsage: unknown;

    const createStream = (includeUsage: boolean, includeThinking: boolean) =>
      client.chat.completions.create(
        {
          model,
          messages,
          ...(this.config.temperature !== undefined ? { temperature: this.config.temperature } : {}),
          stream: true as const,
          ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
          ...(includeThinking ? thinkingParams : {}),
        } as Parameters<OpenAI["chat"]["completions"]["create"]>[0] & { stream: true },
        { signal }
      );

    let stream;
    try {
      stream = await createStream(true, hasThinking);
    } catch {
      // Fallback if provider rejects stream_options or thinking params
      try {
        stream = await createStream(false, hasThinking);
      } catch (err) {
        if (!hasThinking) throw err;
        stream = await createStream(false, false);
      }
    }

    try {
      for await (const chunk of stream) {
        if (chunk.usage) capturedUsage = chunk.usage;
        const delta = chunk.choices[0]?.delta?.content;
        if (delta) yield delta;
      }
    } finally {
      onUsage?.({
        role,
        model,
        durationMs: Date.now() - t0,
        ...extractUsageNumbers(capturedUsage),
      });
    }
  }
}
