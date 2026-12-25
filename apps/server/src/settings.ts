import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { loadLlmConfig, OpenAiLlmClient } from "@chalkai-physics/orchestrator";
import { loadVolcSpeechConfig, DoubaoTtsClient } from "@chalkai-physics/volc";

const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i;
const model = z.string().trim().max(200);
const secret = z.string().trim().max(4096).default("");
const schema = z.object({
  baseUrl: z.string().trim().max(512).url().transform(s => s.replace(/\/+$/, "")),
  model: model.min(1),
  solver: model.default(""),
  qa: model.default(""),
  vision: model.default(""),
  apiKey: secret,
  speech: z.enum(["browser", "volc", "off"]),
  speechKey: secret,
  thinking: z.enum(["", "off", "minimal", "low", "medium", "high"]).default(""),
});
type Config = z.infer<typeof schema>;
class InputError extends Error {}

function publicEndpoint(value: string) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.search || url.hash) return "";
  return value.replace(/\/+$/, "");
}

function parse(body: unknown) {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new InputError("请检查接口地址、模型名称和语音设置。");
  const url = new URL(parsed.data.baseUrl);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === "https:" || (url.protocol === "http:" && loopback.test(url.hostname)))) {
    throw new InputError("请使用 HTTPS 或本机 HTTP 地址，地址中不能包含凭证或查询参数。");
  }
  return parsed.data;
}

export class LocalSettings {
  private saved?: Config;
  llm!: OpenAiLlmClient;
  tts!: DoubaoTtsClient;

  constructor(private file: string, private env: NodeJS.ProcessEnv = process.env) {
    this.apply(fs.existsSync(file) ? parse(JSON.parse(fs.readFileSync(file, "utf8"))) : undefined);
  }

  private get ollamaOrigin() {
    return this.env.PT_CONTAINER === "1" ? "http://host.docker.internal:11434" : "http://127.0.0.1:11434";
  }

  private modelEndpoint(url: string) {
    return url === "http://127.0.0.1:11434/v1" ? this.ollamaOrigin + "/v1" : url;
  }

  async listOllamaModels() {
    try {
      const response = await fetch(this.ollamaOrigin + "/api/tags", {
        redirect: "error", signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) throw new Error();
      const { models } = z.object({
        models: z.array(z.object({ name: model.min(1) }).nullable().catch(null)),
      }).parse(await response.json());
      return { models: [...new Set(models.flatMap(item => item ? [item.name] : []))] };
    } catch {
      throw new InputError("请先启动本机 Ollama，再点「刷新列表」。");
    }
  }

  private apply(config?: Config) {
    const env = { ...this.env };
    const base = loadLlmConfig(env);
    if (config) {
      const same = config.baseUrl === base.baseUrl.replace(/\/+$/, "");
      // A local profile never borrows per-role credentials or endpoints from another provider.
      if (!same || config.apiKey) {
        for (const role of ["SOLVER", "VISION"]) {
          delete env["LLM_" + role + "_API_KEY"];
          delete env["LLM_" + role + "_BASE_URL"];
        }
      }
      env.LLM_BASE_URL = this.modelEndpoint(config.baseUrl);
      env.LLM_API_KEY = config.apiKey || (same ? base.apiKey : "") ||
        (loopback.test(new URL(config.baseUrl).hostname) ? "local" : "");
      env.LLM_MODEL_LECTURER = config.model;
      env.LLM_MODEL_SOLVER = config.solver || config.model;
      env.LLM_MODEL_QA = config.qa || config.model;
      env.LLM_MODEL_VISION = config.vision || config.model;
      env.LLM_THINKING_LEVEL = config.thinking;
      if (config.thinking || !same) {
        for (const role of ["SOLVER", "LECTURER", "QA", "VISION"]) delete env["LLM_THINKING_LEVEL_" + role];
      }
      env.VOLC_SPEECH_API_KEY = config.speech === "volc" ? config.speechKey || env.VOLC_SPEECH_API_KEY : "";
    }
    this.llm = new OpenAiLlmClient(loadLlmConfig(env));
    this.tts = new DoubaoTtsClient(loadVolcSpeechConfig(env));
    this.saved = config;
  }

  view() {
    const { models, thinkingLevels } = this.llm.config;
    const baseUrl = this.saved?.baseUrl ?? this.llm.config.baseUrl;
    const same = baseUrl.replace(/\/+$/, "") === loadLlmConfig(this.env).baseUrl.replace(/\/+$/, "");
    return {
      model: models.lecturer, baseUrl: publicEndpoint(baseUrl),
      solver: models.solver === models.lecturer ? "" : models.solver,
      qa: models.qa === models.lecturer ? "" : models.qa,
      vision: models.vision === models.lecturer ? "" : models.vision,
      thinking: this.saved?.thinking ?? thinkingLevels.lecturer ?? "",
      speech: this.saved?.speech ?? (this.tts.isConfigured() ? "volc" : "browser"),
      configured: this.llm.isConfigured(), saved: Boolean(this.saved),
      hasKey: Boolean(this.saved?.apiKey || (same && this.env.LLM_API_KEY?.trim())),
      hasSpeechKey: Boolean(this.saved?.speechKey || this.env.VOLC_SPEECH_API_KEY?.trim()),
    };
  }

  private prepare(body: unknown, testing = false) {
    const config = parse(body);
    const same = config.baseUrl === this.view().baseUrl;
    if (!config.apiKey && same) config.apiKey = this.saved?.apiKey || "";
    if (!config.apiKey && !(same && this.view().hasKey) && !loopback.test(new URL(config.baseUrl).hostname)) {
      throw new InputError("请填写该接口的 API Key。切换地址后需重新输入密钥。");
    }
    if (config.speech !== "volc") config.speechKey = "";
    else if (!config.speechKey && this.saved?.speechKey) config.speechKey = this.saved.speechKey;
    if (!testing && config.speech === "volc" && !config.speechKey && !this.env.VOLC_SPEECH_API_KEY?.trim()) {
      throw new InputError("请填写豆包语音密钥，或选择浏览器朗读。");
    }
    return config;
  }

  save(body: unknown) {
    const config = this.prepare(body);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + "." + randomUUID();
    try {
      fs.writeFileSync(tmp, JSON.stringify(config), { flag: "wx", mode: 0o600 });
      fs.renameSync(tmp, this.file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    this.apply(config);
  }

  reset() {
    fs.rmSync(this.file, { force: true });
    this.apply();
  }

  async test(body: unknown) {
    const config = this.prepare(body, true);
    const key = config.apiKey || (config.baseUrl === this.view().baseUrl && this.view().hasKey
      ? this.llm.config.apiKey : "local");
    try {
      const res = await fetch(this.modelEndpoint(config.baseUrl) + "/chat/completions", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(20000),
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model, messages: [{ role: "user", content: "Reply with OK" }], max_tokens: 32,
        }),
      });
      if (!res.ok) {
        const hint = [401, 403].includes(res.status) ? "请检查密钥和模型权限" :
          res.status === 429 ? "请检查额度或稍后再试" : "请检查接口地址和模型名称";
        throw new InputError("模型服务返回 " + res.status + "，" + hint + "。");
      }
      const data = await res.json() as { choices?: { message?: unknown }[] };
      if (!data.choices?.[0]?.message) throw new InputError("接口未返回兼容的对话结果。");
    } catch (e) {
      if (e instanceof InputError) throw e;
      throw new InputError("无法连接模型，请检查地址、网络或本地模型服务是否已启动。");
    }
  }
}

export function allowOrigin(origin: string | undefined, host: string, singlePort: boolean) {
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return false;
  if (!origin || origin === "http://" + host) return true;
  return !singlePort && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):3000$/.test(origin);
}

export function installLocalRoutes(app: FastifyInstance, settings: LocalSettings, singlePort: boolean) {
  app.addHook("onRequest", async (req, reply) => {
    if (!allowOrigin(req.headers.origin, req.headers.host ?? "", singlePort)) {
      return reply.code(403).send({ error: "仅允许本机访问" });
    }
  });
  app.get("/api/settings", async (_, reply) =>
    reply.header("Cache-Control", "no-store").send(settings.view()));
  const actions: Record<string, (req: FastifyRequest) => unknown> = {
    "": req => { settings.save(req.body); return settings.view(); },
    "/test": async req => { await settings.test(req.body); return { ok: true }; },
    "/reset": () => { settings.reset(); return settings.view(); },
    "/ollama": () => settings.listOllamaModels(),
  };
  for (const [route, action] of Object.entries(actions)) {
    app.post("/api/settings" + route, { bodyLimit: 16384 }, async (req, reply) => {
      if (req.headers["x-physics-local"] !== "1") return reply.code(403).send({ error: "请从本机设置页面操作" });
      try {
        return await action(req);
      } catch (e) {
        if (e instanceof InputError) return reply.code(400).send({ error: e.message });
        return reply.code(500).send({ error: "无法更新本机设置，请检查数据目录的写入权限。" });
      }
    });
  }
}
