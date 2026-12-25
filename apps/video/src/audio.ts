import path from "node:path";

export interface AudioTrack {
  /** Absolute path to a step narration file (mp3 / ogg / wav / raw pcm). */
  file: string;
  /** Absolute start time on the lesson timeline. */
  offsetMs: number;
}

export interface AudioMixOptions {
  /** Optional background music (looped, low volume, faded out at the end). */
  bgmFile?: string;
  /** Linear gain for BGM, default 0.12. */
  bgmVolume?: number;
  /** Sample rate used for raw `.pcm` narration (from VOLC_TTS_SAMPLE_RATE). */
  pcmSampleRate?: number;
}

function inputArgsFor(file: string, pcmSampleRate: number): string[] {
  if (path.extname(file).toLowerCase() === ".pcm") {
    return ["-f", "s16le", "-ar", String(pcmSampleRate), "-ac", "1", "-i", file];
  }
  return ["-i", file];
}

/**
 * Builds ffmpeg arguments that place every narration clip at its exact timeline offset,
 * optionally layer looping BGM underneath, and render a fixed-length AAC track.
 */
export function buildAudioMixArgs(
  tracks: AudioTrack[],
  totalMs: number,
  outFile: string,
  opts: AudioMixOptions = {}
): string[] {
  const totalSec = (Math.max(100, totalMs) / 1000).toFixed(3);
  const pcmRate = opts.pcmSampleRate ?? 24000;
  const args: string[] = ["-y", "-hide_banner", "-loglevel", "error"];
  const filters: string[] = [];
  let inputIdx = 0;

  const voiceLabels: string[] = [];
  for (const t of tracks) {
    args.push(...inputArgsFor(t.file, pcmRate));
    const delay = Math.max(0, Math.round(t.offsetMs));
    const label = `v${inputIdx}`;
    filters.push(
      `[${inputIdx}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay=delays=${delay}:all=1[${label}]`
    );
    voiceLabels.push(`[${label}]`);
    inputIdx++;
  }

  // Silent bed guarantees a full-length track even without narration
  args.push("-f", "lavfi", "-t", totalSec, "-i", "anullsrc=r=44100:cl=stereo");
  const silenceLabel = `[${inputIdx}:a]`;
  inputIdx++;

  const mixInputs = [silenceLabel, ...voiceLabels];
  filters.push(
    `${mixInputs.join("")}amix=inputs=${mixInputs.length}:normalize=0:dropout_transition=0:duration=first[voice]`
  );

  let outLabel = "[voice]";
  if (opts.bgmFile) {
    args.push("-stream_loop", "-1", "-i", opts.bgmFile);
    const vol = opts.bgmVolume ?? 0.12;
    const fadeStart = Math.max(0, Number(totalSec) - 2).toFixed(3);
    filters.push(
      `[${inputIdx}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${vol},atrim=0:${totalSec},afade=t=in:d=1,afade=t=out:st=${fadeStart}:d=2[bgm]`
    );
    filters.push(`[voice][bgm]amix=inputs=2:normalize=0:dropout_transition=0:duration=first[mix]`);
    outLabel = "[mix]";
    inputIdx++;
  }

  args.push(
    "-filter_complex",
    filters.join(";"),
    "-map",
    outLabel,
    "-t",
    totalSec,
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "44100",
    "-ac",
    "2",
    outFile
  );
  return args;
}
