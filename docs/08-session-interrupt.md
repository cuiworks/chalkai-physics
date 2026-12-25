# 08 会话与打断机制

## 1. 会话状态机

```mermaid
stateDiagram-v2
    [*] --> Preparing: 提交题目
    Preparing --> Playing: 第 1 个 step 就绪
    Playing --> Playing: 后续 step 边生成边入队
    Playing --> Paused: 学生点暂停
    Paused --> Playing: 继续
    Playing --> Listening: 打断（按住说话 / 输入 / 点选图形）
    Paused --> Listening: 提问
    Listening --> Answering: 问题确定
    Answering --> Playing: 插讲结束，回到断点
    Answering --> Listening: 继续追问
    Playing --> Checkpoint: ask 动作
    Checkpoint --> Playing: 作答 → 反馈
    Playing --> Finished: 全部讲完
    Finished --> Listening: 讲完后继续提问
```

- 生成与播放解耦：服务端维护 `generatedSteps` 队列，前端维护播放位置；播放追上生成时显示“思考中”并等待。

## 2. WebSocket 协议（`/ws`）

消息统一格式 `{ type, sessionId, payload }`。

### 客户端 → 服务端
| type | payload |
|---|---|
| `session.start` | `{ text?, imageBase64?, grade, mode, theme? }` |
| `session.resume` | `{ sessionId }`（断线重连） |
| `playback.position` | `{ stepId, t }`（定期上报，用于打断上下文） |
| `interrupt.begin` | `{ stepId, t, via: "voice" \| "text" \| "click", objectId? }` |
| `asr.audio` | 二进制 PCM 帧 |
| `asr.end` | `{}` |
| `question.text` | `{ text, objectId? }` |
| `checkpoint.answer` | `{ stepId, choice? , text? }` |
| `qa.done` | `{}`（插讲播放完，恢复主线） |
| `feedback` | `{ stepId?, rating?, comment }` |

### 服务端 → 客户端
| type | payload |
|---|---|
| `session.created` | `{ sessionId, cached: boolean }` |
| `status` | `{ stage: "parsing" \| "solving" \| "verifying" \| "planning" \| "lecturing" }` |
| `lesson.meta` | `{ meta, board }` |
| `step.ready` | `{ step, audioUrl, durationMs, cueTimes, words }` |
| `lesson.complete` | `{ totalSteps }` |
| `asr.partial` / `asr.final` | `{ text }` |
| `qa.step.ready` | 同 `step.ready`，`layer: "qa"` |
| `qa.complete` | `{}` |
| `checkpoint.feedback` | `{ correct, explainStep? }` |
| `error` | `{ code, message, retryable }` |

## 3. 打断流程

```mermaid
sequenceDiagram
    participant S as 学生
    participant FE as 前端
    participant BE as 服务端
    participant QA as QA Agent
    S->>FE: 按住说话 / 输入 / 点击白板对象
    FE->>FE: 立即暂停音频与时间轴（本地，0 延迟）
    FE->>BE: interrupt.begin {stepId, t, via, objectId}
    BE->>BE: 暂停后续 step 的语音合成（已生成的保留）
    S->>FE: 说话
    FE->>BE: asr.audio ...
    BE-->>FE: asr.partial / asr.final
    BE->>QA: 问题 + 上下文
    QA-->>BE: qa steps（流式）
    BE-->>FE: qa.step.ready（含音频）
    FE->>FE: qa 图层播放
    FE->>BE: qa.done
    FE->>FE: 恢复主线（从断点所在 step 的开头或断点时刻）
```

### 细节
- **恢复位置**：默认回到被打断句子的开头（按 `words` 时间戳找到句首），避免话说一半。
- **插讲图层**：qa 图层画在主线之上；插讲结束后辅助图淡出，主线高亮被引用对象 1 秒后恢复正常。学生可选“保留插讲标注”。
- **点选提问**：点击对象 → 弹出快捷问题（“为什么是这个方向？”“这个力是谁施加的？”“再讲一遍”）或自由输入。
- **检查点**：`ask` 动作暂停播放，显示选项；答对 → 简短肯定继续；答错 → QA 生成一段讲解后继续。
- **快捷操作**：“再讲一遍这一步”（seekToStep，不调用 AI）、“讲慢一点”（倍速 0.8）、“跳到答案”。

## 4. 缓存与持久化
- 题目规范化（去空白、统一标点、数字单位格式）+ 年级 → 哈希；命中缓存直接回放（插讲仍实时生成）。
- 表：`lessons`、`steps`（含 DSL、音频路径、cueTimes）、`sessions`、`qa_turns`、`feedback`。
- 插讲中被反馈“讲错了”的内容进入老师审阅队列。
