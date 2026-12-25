# 07 模型与语音接入

所有凭证只在服务端使用，浏览器不直连上游模型或语音接口。配置项见 [.env.example](../.env.example)。

## 1. LLM（OpenAI 兼容 SDK）

- 统一使用官方 `openai` Node SDK，通过 `LLM_BASE_URL` 和 `LLM_API_KEY` 初始化，可无缝切换 OpenAI、DeepSeek、火山方舟、OpenRouter 或自建代理网关。
- 按角色分别配置模型：`LLM_MODEL_SOLVER`（解题）、`LLM_MODEL_LECTURER`（大纲与讲稿）、`LLM_MODEL_QA`（插讲问答）、`LLM_MODEL_VISION`（拍照识题）；也支持按角色单独覆盖 `LLM_SOLVER_BASE_URL` / `LLM_VISION_BASE_URL`。
- 结构化输出：默认 `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }`；如果所用模型不支持，将 `LLM_STRUCTURED_OUTPUT` 设为 `json_object`，由 zod 校验与 Repair 兜底。
- 视觉：图片以 `data:image/...;base64,...` 或 URL 传入标准 OpenAI `image_url` 内容块。

| 角色 | 选型建议 |
|---|---|
| `LLM_MODEL_SOLVER` | 推理能力强的模型（准确优先） |
| `LLM_MODEL_LECTURER` / `LLM_MODEL_QA` | 响应快、支持流式的模型（降低首屏和打断延迟） |
| `LLM_MODEL_VISION` | 支持图片输入的多模态模型 |

## 2. 豆包语音合成 2.0（Agent Plan 订阅版）

> 订阅版接口统一走 `openspeech.bytedance.com/api/v3/plan/...`，**切勿走** `ark.cn-beijing.volces.com/api/v3`（会产生额外费用）。

- **鉴权请求头**（统一单一 Key，无需旧版 AppID/AccessToken）：
  - `X-Api-Key: ${VOLC_SPEECH_API_KEY}`
  - `X-Api-Resource-Id: seed-tts-2.0`
  - `X-Api-Request-Id: <uuid>`（WS 协议带 `X-Api-Connect-Id`）
- **三种接口**（通过 `VOLC_TTS_PROTOCOL` 切换，默认 `http` 即可满足按步合成且最稳定）：
  - HTTP 流式分块（推荐主路径）：`POST https://openspeech.bytedance.com/api/v3/plan/tts/unidirectional`
  - WS 流式输出：`wss://openspeech.bytedance.com/api/v3/plan/tts/unidirectional/stream`
  - WS 双向流式：`wss://openspeech.bytedance.com/api/v3/plan/tts/bidirection`
- 参数：`req_params.speaker = VOLC_TTS_SPEAKER`（默认 `zh_female_vv_uranus_bigtts`）、`audio_params { format, sample_rate, speech_rate, loudness_rate, enable_timestamp: true }`。
- 校验终态码 `20000000` 且音频非空才视为成功。

### 每个 step 的合成流程
1. `say` 去掉 `[[cue]]`，记录每个 cue 在纯文本中的字符位置。
2. 调用订阅版接口合成，收集音频块与服务端真实词级时间戳 `words[{word, startTime, endTime}]`。
3. **cue 对齐**：将 `words` 拼接序列与原文做编辑距离对齐（容忍数字转写、标点等差异），cue 字符位置 → 后一个词的 `startTime`。
4. 对齐失败（无时间戳或匹配率 < 80%）→ 按字符比例估算 cue 时间。
5. 产物：`{ audioUrl, durationMs, cueTimes: Record<cue, ms>, words }`，音频写入 `AUDIO_STORAGE_DIR`。

### 并发缓冲
- 合成比播放快，保持 1~2 个 step 的预合成缓冲；打断时通过 `AbortController` 取消尚未开始的合成。

## 3. 豆包流式语音识别 2.0（Agent Plan 订阅版）

- **地址**：
  - 双向流式（推荐，实时出字）：`wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_async`
  - 流式输出（录完返回）：`wss://openspeech.bytedance.com/api/v3/plan/sauc/bigmodel_nostream`
- **鉴权请求头**：
  - `X-Api-Key: ${VOLC_SPEECH_API_KEY}`
  - `X-Api-Resource-Id: volc.seedasr.sauc.duration`
  - `X-Api-Connect-Id: <uuid>`
- 音频：16kHz、16bit（s16le）、单声道 PCM，约 100~200ms 一包。
- 结果：实时返回 `asr.delta`（当前完整文本，可能修订）与最终结果（开启 `enable_punc` 与 `enable_itn`）。

### 代理方式
浏览器 WebSocket 不能自定义请求头，且不能暴露密钥，所以：
```
浏览器 AudioWorklet 采集 → 重采样 16k PCM → 自己的服务器 /ws（asr.audio 消息）
服务器 → 火山语音识别 WebSocket（带鉴权头）
火山 → 服务器 → 浏览器（asr.partial / asr.final）
```

### 交互方式
- 默认“按住说话”（松开即结束），最稳定。
- 可选“免按键”：语音识别结果出现即视为打断（需回声消除，`getUserMedia({ echoCancellation: true })`，并在讲解播放时提高触发阈值）。

## 4. 错误与降级
| 情况 | 处理 |
|---|---|
| LLM 超时 / 限流 | 指数退避重试 2 次；Lecturer 失败时保留已生成步骤并提示重试 |
| 结构化输出不支持 | 自动降级 `json_object` + zod 校验 |
| 语音合成失败 | 重试 1 次；仍失败则该步改为字幕 + 按字数估算时长播放（无声） |
| 时间戳缺失 | 按字符比例估算 cue |
| 语音识别失败 | 提示改用文字输入 |
