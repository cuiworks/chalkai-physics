import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadLlmConfig } from "@chalkai-physics/orchestrator";
import { LocalSettings, installLocalRoutes } from "./settings.js";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture(env: NodeJS.ProcessEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-settings-"));
  dirs.push(dir);
  const file = path.join(dir, "settings.json");
  const settings = new LocalSettings(file, env);
  const app = Fastify();
  installLocalRoutes(app, settings, true);
  const request = (body?: object, endpoint = "", origin = "http://localhost:3000") =>
    app.inject({
      method: body ? "POST" : "GET",
      url: "/api/settings" + endpoint,
      headers: { host: "localhost:3000", origin, "x-physics-local": "1" },
      payload: body,
    });
  return { app, settings, file, request };
}
const form = {
  baseUrl: "https://example.org/v1", model: "physics", speech: "browser", apiKey: "test-secret",
};

describe("local configuration", () => {
  it("inherits a non-empty default for blank example values", () => {
    expect(loadLlmConfig({
      LLM_MODEL_LECTURER: " ", LLM_MODEL_SOLVER: "", LLM_MODEL_QA: " ", LLM_MODEL_VISION: "",
    }).models).toEqual({ solver: "gpt-4o-mini", lecturer: "gpt-4o-mini", qa: "gpt-4o-mini", vision: "gpt-4o-mini" });
    expect(loadLlmConfig({ LLM_MODEL_SOLVER: "first", LLM_MODEL_LECTURER: "", LLM_MODEL_VISION: "" }).models.vision).toBe("first");
  });

  it("starts without a key, applies settings live and reloads them privately", async () => {
    const { request, settings, file } = fixture();
    expect((await request()).json()).toMatchObject({ configured: false, speech: "browser" });
    const saved = await request({ ...form, solver: "alternate", speech: "volc", speechKey: "speech-secret" });
    expect(saved.statusCode).toBe(200);
    expect(saved.body).not.toContain("secret");
    expect(settings.llm.config.models).toMatchObject({ solver: "alternate", lecturer: "physics", qa: "physics" });
    expect(settings.tts.isConfigured()).toBe(true);
    const next = new LocalSettings(file, {});
    expect(next.llm.config.apiKey).toBe("test-secret");
    expect(next.tts.config.apiKey).toBe("speech-secret");
    if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o077).toBe(0);
    expect((await request({ ...form, apiKey: "" })).statusCode).toBe(200);
    expect(settings.tts.isConfigured()).toBe(false);
    expect(settings.llm.config.apiKey).toBe("test-secret");
    await request({}, "/reset");
    expect(settings.llm.isConfigured()).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("never forwards an old key to a changed endpoint or leaks it to the browser", async () => {
    const { request, settings, file } = fixture({ LLM_API_KEY: "environment-secret", LLM_SOLVER_API_KEY: "solver-secret" });
    expect((await request()).body).not.toContain("secret");
    expect((await request({ ...form, apiKey: "" })).statusCode).toBe(400);
    expect((await request({ ...form, apiKey: "" }, "/test")).statusCode).toBe(400);
    expect(fs.existsSync(file)).toBe(false);
    await request(form);
    expect(settings.llm.config.overrides.solver).toBeUndefined();
    expect((await request({ ...form, baseUrl: "http://example.org" })).statusCode).toBe(400);
    expect((await request({ ...form, baseUrl: "https://user:pass@example.org" })).statusCode).toBe(400);
    expect(settings.llm.config.baseUrl).toBe(form.baseUrl);
    await request({}, "/reset");
    expect(settings.llm.config.apiKey).toBe("environment-secret");
  });

  it("allows keyless loopback models and tests a real chat response without saving", async () => {
    const { request, file, settings } = fixture();
    const server = Fastify();
    server.post("/v1/chat/completions", (req, reply) => {
      if ((req.body as { model: string }).model === "bad") return reply.code(401).send({ error: "private-string" });
      return { choices: [{ message: { content: "OK" } }] };
    });
    const baseUrl = (await server.listen({ host: "127.0.0.1", port: 0 })) + "/v1";
    try {
      const local = { ...form, apiKey: "", baseUrl };
      expect((await request(local, "/test")).statusCode).toBe(200);
      const failed = await request({ ...local, model: "bad" }, "/test");
      expect(failed.statusCode).toBe(400);
      expect(failed.body).not.toContain("private-string");
      expect(fs.existsSync(file)).toBe(false);
      expect((await request(local)).statusCode).toBe(200);
      expect(settings.llm.isConfigured()).toBe(true);
      expect((await request()).json().hasKey).toBe(false);
    } finally {
      await server.close();
    }
  });

  it("keeps credentials in legacy environment URLs out of the settings response", async () => {
    const { request } = fixture({ LLM_BASE_URL: "https://user:test-secret@example.org/v1?key=more-secret" });
    expect((await request()).body).not.toContain("secret");
  });

  it.each(["0", "1"])("lists only installed names from the fixed Ollama host (container %s)", async container => {
    const { request } = fixture({ PT_CONTAINER: container, LLM_API_KEY: "secret" });
    const fetchModels = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      models: [{ name: "physics:7b", details: "extra" }, {}, { name: "physics:7b" }, { name: "tiny" }],
    }));
    const result = await request({ baseUrl: "https://example.org" }, "/ollama");
    expect(result.json()).toEqual({ models: ["physics:7b", "tiny"] });
    const host = container === "1" ? "host.docker.internal" : "127.0.0.1";
    expect(fetchModels).toHaveBeenCalledWith(`http://${host}:11434/api/tags`, expect.objectContaining({ redirect: "error" }));
    expect(fetchModels.mock.calls[0][1]?.headers).toBeUndefined();
  });

  it("distinguishes an empty library from unavailable Ollama without changing settings", async () => {
    const { request, file } = fixture();
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ models: [] }))
      .mockRejectedValueOnce(new Error("private error"));
    expect((await request({}, "/ollama")).json()).toEqual({ models: [] });
    const error = await request({}, "/ollama");
    expect(error.statusCode).toBe(400);
    expect(error.json().error).toMatch(/启动.*Ollama/);
    expect(error.body).not.toContain("private error");
    expect(fs.existsSync(file)).toBe(false);
  });

  it("routes the Ollama preset to the host only in the local container", async () => {
    const { request, settings } = fixture({ PT_CONTAINER: "1" });
    const baseUrl = "http://127.0.0.1:11434/v1";
    const res = await request({ ...form, apiKey: "", baseUrl });
    expect(res.statusCode).toBe(200);
    expect(settings.llm.config.baseUrl).toBe("http://host.docker.internal:11434/v1");
    expect(res.json().baseUrl).toBe(baseUrl);
    expect(res.json().hasKey).toBe(false);
  });

  it("rejects foreign origins and rebinding hosts, including on WebSocket handshakes", async () => {
    const { app, request } = fixture();
    app.get("/ws", () => "ok");
    expect((await request(form, "", "https://external.invalid")).statusCode).toBe(403);
    expect((await request(form, "", "http://localhost:9999")).statusCode).toBe(403);
    expect((await app.inject({ url: "/ws", headers: { host: "external.invalid" } })).statusCode).toBe(403);
    expect((await app.inject({ url: "/ws", headers: { host: "localhost", origin: "null" } })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/api/settings", payload: form })).statusCode).toBe(403);
  });
});
