import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { FigureRegistry } from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";
import { installLocalRoutes, LocalSettings } from "./settings.js";
import { LessonJobManager } from "./jobs.js";
import { ensureBuiltinSampleInStore, loadBuiltinSamples } from "./samples.js";
import { defaultDatabasePath, LessonStore } from "./store.js";
import { attachWsSession } from "./session.js";
import { closePdfBrowser } from "./pdf/chromium.js";
import { exportLessonPdf, parsePdfTheme } from "./pdf/exporter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

if (!process.env.PT_IGNORE_ENV) dotenv.config({ path: path.join(repoRoot, ".env") });
const webDir = process.env.PT_WEB_DIR;
const port = Number(process.env.SERVER_PORT ?? 8787);
const dataDir = path.resolve(repoRoot, process.env.PT_DATA_DIR || "data");

function resolveRequestBaseUrl(req: { headers: { host?: string } }) {
  return webDir ? "" : "http://" + req.headers.host;
}
const dbUrl = process.env.DATABASE_URL ?? defaultDatabasePath(dataDir);
const resolvedDb = dbUrl.startsWith("file:./")
  ? path.join(repoRoot, dbUrl.slice("file:./".length))
  : dbUrl;
const audioDirRaw = process.env.AUDIO_STORAGE_DIR ?? path.join(dataDir, "audio");
const audioDir = path.isAbsolute(audioDirRaw) ? audioDirRaw : path.resolve(repoRoot, audioDirRaw);
const imageDirRaw = process.env.IMAGE_STORAGE_DIR ?? path.join(dataDir, "images");
const imageDir = path.isAbsolute(imageDirRaw) ? imageDirRaw : path.resolve(repoRoot, imageDirRaw);
const cacheEnabled = (process.env.LESSON_CACHE_ENABLED ?? "true") !== "false";

const registry = new FigureRegistry()
  .register(corePack)
  .register(mechanicsPack)
  .register(kinematicsPack)
  .register(electricityPack)
  .register(electromagnetismPack)
  .register(opticsPack)
  .register(thermalWavesPack);
const settings = new LocalSettings(path.join(dataDir, "settings.json"));
const store = new LessonStore(resolvedDb, audioDir, imageDir);
const builtinSamples = loadBuiltinSamples();
const jobs = new LessonJobManager({
  get llm() { return settings.llm; },
  get tts() { return settings.tts; },
  registry, store,
});

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

installLocalRoutes(app, settings, Boolean(webDir));
if (!webDir) await app.register(cors, {
  origin: /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):3000$/,
  exposedHeaders: ["Content-Disposition"],
});
await app.register(websocket, {
  options: { maxPayload: 10 * 1024 * 1024 },
});
await app.register(fastifyStatic, {
  root: audioDir,
  prefix: "/audio/",
});
await app.register(fastifyStatic, {
  root: imageDir,
  prefix: "/images/",
  decorateReply: false,
});

if (webDir) {
  await app.register(fastifyStatic, {
    root: webDir, extensions: ["html"], decorateReply: false,
  });
  // A lesson also has a review/ directory, so resolve its HTML explicitly.
  for (const suffix of ["", "/review"]) {
    app.get<{ Params: { id: string } }>("/lesson/:id(^[a-zA-Z0-9_-]+)" + suffix, (req, reply) => {
      const id = req.params.id;
      const page = id.startsWith("les_") ? "saved" : id;
      return reply.sendFile("lesson/" + page + suffix + ".html", webDir);
    });
  }
}

app.get("/api/health", async () => ({
  ok: true,
  llmConfigured: settings.llm.isConfigured(),
  ttsConfigured: settings.tts.isConfigured(),
  registeredFigures: registry.list().length,
  samples: builtinSamples.size,
}));

app.get("/api/lessons", async (req) => {
  const baseUrl = resolveRequestBaseUrl(req);
  return {
    lessons: store.listLessons(30).map((l) => ({
      ...l,
      problemImageUrl: l.problemImage ? `${baseUrl}/images/${l.problemImage}` : null,
    })),
  };
});

app.get<{ Params: { id: string } }>("/api/lessons/:id", async (req, reply) => {
  const lesson =
    ensureBuiltinSampleInStore(req.params.id, store, builtinSamples) ??
    store.getLesson(req.params.id);
  if (!lesson) return reply.code(404).send({ error: "Not found" });
  const baseUrl = resolveRequestBaseUrl(req);
  return {
    ...lesson,
    problemImageUrl: lesson.problemImage ? `${baseUrl}/images/${lesson.problemImage}` : null,
    steps: lesson.steps.map((s) => ({
      ...s,
      audioUrl: s.audioFile ? `${baseUrl}/audio/${s.audioFile}` : null,
    })),
  };
});

app.get<{ Params: { id: string }; Querystring: { theme?: string } }>(
  "/api/lessons/:id/pdf",
  async (req, reply) => {
    const lesson =
      ensureBuiltinSampleInStore(req.params.id, store, builtinSamples) ??
      store.getLesson(req.params.id);
    if (!lesson) return reply.code(404).send({ error: "未找到该讲解记录" });
    if (lesson.steps.length === 0) {
      return reply.code(400).send({ error: "该讲解尚无步骤内容，无法导出 PDF" });
    }

    try {
      const theme = parsePdfTheme(req.query?.theme);
      const { buffer, filename } = await exportLessonPdf(lesson, store, { theme });
      const asciiFallback = `${lesson.id.replace(/[^a-zA-Z0-9_-]/g, "") || "lesson"}.pdf`;
      const encodedName = encodeURIComponent(filename);

      reply
        .header("Content-Type", "application/pdf")
        .header(
          "Content-Disposition",
          `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedName}`
        )
        .header("Cache-Control", "no-store");
      return reply.send(buffer);
    } catch (err) {
      req.log.error(err, "PDF export failed");
      const message = err instanceof Error ? err.message : "PDF 生成失败";
      return reply.code(500).send({ error: message });
    }
  }
);

app.get<{ Params: { id: string } }>("/api/lessons/:id/feedback", async (req) => ({
  feedback: store.listFeedback(req.params.id),
}));

app.post<{
  Params: { id: string };
  Body: { stepId?: string; rating?: number; comment: string };
}>("/api/lessons/:id/feedback", async (req, reply) => {
  if (!req.body?.comment) return reply.code(400).send({ error: "comment is required" });
  store.addFeedback(req.params.id, req.body.stepId ?? null, req.body.rating ?? null, req.body.comment);
  return { ok: true, feedback: store.listFeedback(req.params.id) };
});

app.get("/ws", { websocket: true }, (socket, req) => {
  attachWsSession(socket, {
    get llm() { return settings.llm; },
    get tts() { return settings.tts; },
    registry,
    store,
    jobs,
    builtinSamples,
    publicServerUrl: resolveRequestBaseUrl(req),
    cacheEnabled,
  });
});

app.addHook("onClose", async () => {
  jobs.shutdown();
  await closePdfBrowser();
  store.close();
});

const host = process.env.PT_CONTAINER === "1" ? "0.0.0.0" : "127.0.0.1";
const address = await app.listen({ port, host });
console.log("ChalkAI Physics 已就绪 " + address);
process.send?.({ ready: true, address });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close());
}
