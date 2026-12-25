export interface VolcSpeechConfig {
  apiKey: string;
  tts: {
    protocol: "http" | "ws-unidirectional" | "ws-bidirectional";
    httpUrl: string;
    wsUniUrl: string;
    wsBiUrl: string;
    resourceId: string;
    speaker: string;
    format: "mp3" | "ogg_opus" | "pcm";
    sampleRate: number;
    speechRate: number;
    loudnessRate: number;
    enableTimestamp: boolean;
  };
  asr: {
    url: string;
    nostreamUrl: string;
    resourceId: string;
    sampleRate: number;
    enablePunc: boolean;
    enableItn: boolean;
  };
}

export function loadVolcSpeechConfig(env: NodeJS.ProcessEnv = process.env): VolcSpeechConfig {
  const formatRaw = env.VOLC_TTS_FORMAT ?? "mp3";
  const format =
    formatRaw === "ogg_opus" || formatRaw === "pcm" || formatRaw === "mp3" ? formatRaw : "mp3";

  const protoRaw = env.VOLC_TTS_PROTOCOL ?? "http";
  const protocol =
    protoRaw === "ws-unidirectional" || protoRaw === "ws-bidirectional" ? protoRaw : "http";

  return {
    apiKey: (env.VOLC_SPEECH_API_KEY ?? "").trim(),
    tts: {
      protocol,
      httpUrl:
        env.VOLC_TTS_HTTP_URL ?? "https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional",
      wsUniUrl:
        env.VOLC_TTS_WS_UNI_URL ??
        "wss://openspeech.bytedance.com/api/v3/plan/tts/unidirectional/stream",
      wsBiUrl:
        env.VOLC_TTS_WS_BI_URL ?? "wss://openspeech.bytedance.com/api/v3/plan/tts/bidirection",
      resourceId: env.VOLC_TTS_RESOURCE_ID ?? "seed-tts-2.0",
      speaker: env.VOLC_TTS_SPEAKER ?? "zh_female_vv_uranus_bigtts",
      format,
      sampleRate: Number(env.VOLC_TTS_SAMPLE_RATE ?? 24000),
      speechRate: Number(env.VOLC_TTS_SPEECH_RATE ?? 0),
      loudnessRate: Number(env.VOLC_TTS_LOUDNESS_RATE ?? 0),
      enableTimestamp: (env.VOLC_TTS_ENABLE_TIMESTAMP ?? "true") !== "false",
    },
    asr: {
      url: env.VOLC_ASR_URL ?? "wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_async",
      nostreamUrl:
        env.VOLC_ASR_NOSTREAM_URL ??
        "wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_nostream",
      resourceId: env.VOLC_ASR_RESOURCE_ID ?? "volc.seedasr.sauc.duration",
      sampleRate: Number(env.VOLC_ASR_SAMPLE_RATE ?? 16000),
      enablePunc: (env.VOLC_ASR_ENABLE_PUNC ?? "true") !== "false",
      enableItn: (env.VOLC_ASR_ENABLE_ITN ?? "true") !== "false",
    },
  };
}
