import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { DoubaoTtsClient } from "@chalkai-physics/volc";
import { stepNeedsAudio } from "./jobs.js";
import { ensureBuiltinSampleInStore, loadBuiltinSamples } from "./samples.js";
import { defaultDatabasePath, LessonStore, type StoredStep } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

dotenv.config({ path: path.join(repoRoot, ".env") });

const dbUrl = process.env.DATABASE_URL ?? defaultDatabasePath(path.resolve(repoRoot, process.env.PT_DATA_DIR || "data"));
const resolvedDb = dbUrl.startsWith("file:./")
  ? path.join(repoRoot, dbUrl.slice("file:./".length))
  : dbUrl;
const audioDirRaw = process.env.AUDIO_STORAGE_DIR ?? path.join(process.env.PT_DATA_DIR || "data", "audio");
const audioDir = path.isAbsolute(audioDirRaw) ? audioDirRaw : path.resolve(repoRoot, audioDirRaw);

async function main() {
  const tts = new DoubaoTtsClient();
  const store = new LessonStore(resolvedDb, audioDir);
  const samples = loadBuiltinSamples();

  if (samples.size === 0) {
    console.log("No sample lessons found under examples/lessons.");
    store.close();
    return;
  }

  console.log(
    `Loaded ${samples.size} built-in sample lessons (TTS configured: ${tts.isConfigured() ? "yes" : "no"}).`
  );

  let synthesizedSteps = 0;
  let skippedLessons = 0;

  try {
    for (const [id] of samples) {
      const stored = ensureBuiltinSampleInStore(id, store, samples);
      if (!stored) continue;

      const missingCount = stored.steps.filter((s) => stepNeedsAudio(s, store, tts)).length;
      if (missingCount === 0) {
        skippedLessons += 1;
        console.log(`  [skip] ${id} (${stored.title}) — all ${stored.steps.length} steps ready`);
        continue;
      }

      if (!tts.isConfigured()) {
        console.log(`  [seed-only] ${id} — TTS not configured, stored without audio`);
        continue;
      }

      console.log(`  [tts] ${id} (${stored.title}) — synthesizing ${missingCount}/${stored.steps.length} steps...`);
      let offsetMs = 0;
      const updatedSteps: StoredStep[] = [];
      let failed = 0;

      for (const s of stored.steps) {
        if (stepNeedsAudio(s, store, tts)) {
          const ttsRes = await tts.synthesizeStep(s.step, offsetMs);
          let audioFile: string | null = null;
          if (ttsRes.audioBuffer && ttsRes.audioBuffer.length > 0) {
            const ext = ttsRes.format === "ogg_opus" ? "ogg" : ttsRes.format;
            audioFile = store.saveAudio(id, s.step.id, ttsRes.audioBuffer, ext);
            synthesizedSteps += 1;
          } else {
            failed += 1;
            console.warn(`    ! step ${s.step.id} fell back to silent timing: ${ttsRes.error ?? "unknown"}`);
          }
          offsetMs += ttsRes.timing.durationMs;
          updatedSteps.push({
            step: s.step,
            timing: ttsRes.timing,
            audioFile,
          });
        } else {
          const timing = { ...s.timing, offsetMs };
          offsetMs += timing.durationMs;
          updatedSteps.push({
            step: s.step,
            timing,
            audioFile: s.audioFile,
          });
        }
      }

      store.updateLessonSteps(id, updatedSteps);
      console.log(
        `    done: ${id} (${updatedSteps.length} steps, ${Math.round(offsetMs / 1000)}s${failed > 0 ? `, ${failed} fallback` : ""})`
      );
    }
  } finally {
    store.close();
  }

  console.log(
    `Finished seeding sample lessons: ${samples.size} total, ${skippedLessons} already cached, ${synthesizedSteps} steps newly synthesized.`
  );
}

main().catch((err) => {
  console.error("Failed to seed sample lessons:", err);
  process.exit(1);
});
