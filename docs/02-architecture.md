# 02 ChalkAloud 总体架构

本机版由 Fastify 在同一端口提供静态页面、接口和 WebSocket。源码开发模式可分端口启动。图中模型服务也可指向本机。

## 1. 架构图

```mermaid
flowchart LR
    subgraph Browser["浏览器 apps/web (Next.js)"]
        UI["题目输入 / 拍照"]
        Player["讲解播放器<br/>音频时钟 + 时间轴"]
        Board["board-engine 渲染<br/>SVG + rough.js"]
        Mic["麦克风 / 打断"]
        Teacher["老师审阅"]
    end
    subgraph Server["apps/server (Fastify + ws)"]
        Session["会话管理 / 状态机"]
        Orch["orchestrator<br/>Parser / Solver / Verifier / Planner / Lecturer / QA"]
        TTSP["语音合成适配器"]
        ASRP["语音识别代理"]
        Store["SQLite"]
    end
    subgraph External["外部模型与语音服务"]
        LLM["OpenAI 兼容 LLM<br/>(解题 / 讲稿 / 视觉)"]
        TTS["火山 豆包语音合成"]
        ASR["火山 豆包流式语音识别"]
    end
    UI -- WebSocket --> Session
    Mic -- "PCM 16k" --> ASRP --> ASR
    Session --> Orch --> LLM
    Session --> TTSP --> TTS
    Session -- "step + 音频 + 时间轴" --> Player --> Board
    Session --> Store
    Teacher --> Store
```

## 2. 目录结构

```
chalkaloud/
├── LICENSE / NOTICE
├── scripts/             # 本机启动、打包、许可收集和浏览器验证
├── .env.example
├── package.json / pnpm-workspace.yaml / tsconfig.base.json
├── docs/
├── packages/
│   ├── dsl/              # 讲解脚本类型 + zod schema（前后端共用）
│   ├── board-engine/     # 注册表、场景求解、布局、渲染、时间轴、主题
│   ├── packs/            # 图元插件（按题型域）
│   │   ├── core/
│   │   ├── mechanics/
│   │   ├── kinematics/
│   │   ├── electricity/
│   │   ├── electromagnetism/
│   │   ├── optics/
│   │   └── thermal-waves/
│   ├── orchestrator/     # Agent、提示词、校验修复、数值复算
│   └── volc/             # 豆包语音合成 / 语音识别客户端（LLM 走 openai SDK）
├── apps/
│   ├── server/           # 会话、WebSocket、代理、存储
│   └── web/              # 学生播放器、老师审阅、调试页
├── examples/lessons/     # 手写标准讲解脚本（回归测试 + 少样本示例）
└── eval/problems/        # 带标准答案的评测题库
```

## 3. 包依赖关系

```mermaid
flowchart BT
    dsl --> core["packs/*"]
    dsl --> engine["board-engine"]
    core --> engine
    dsl --> orch["orchestrator"]
    core -. "图元文档 / schema" .-> orch
    volc --> server
    orch --> server
    engine --> web
    dsl --> web
```
- `board-engine` 是纯前端库（不依赖 React），可在浏览器和 Node（服务端预校验、截图测试）中运行。
- `orchestrator` 只依赖图元的 **schema 和文档**，不依赖渲染代码。

## 4. 技术栈

| 层 | 选型 |
|---|---|
| 语言 / 构建 | TypeScript、pnpm workspace、tsup、vitest |
| 前端 | Next.js (App Router)、React、Tailwind |
| 白板 | 自研 SVG 场景 + rough.js + GSAP + MathJax v3（SVG 输出） |
| 后端 | Node 20+、Fastify、ws |
| 存储 | SQLite + drizzle；音频文件存本地目录（后续可换火山 TOS） |
| AI | 统一 OpenAI 兼容 SDK（`openai`），支持任意兼容网关与模型 |
| 语音 | 火山引擎豆包语音合成 V3 双向流式、豆包流式语音识别 |
| 校验 | zod、mathjs |
| 测试 | vitest、Playwright |

## 5. 一次讲题的数据流

1. 前端提交题目（文字 / 图片 + 年级）→ 服务端创建会话。
2. 查讲解缓存（题目规范化哈希）；命中直接回放。
3. Parser 识题 → Solver 解题 → Verifier 复算 → Planner 出大纲。
4. Lecturer 流式输出 step；每个 step：校验 → 场景求解预检 → 语音合成（含时间戳）→ cue 对齐 → 推送前端。
5. 前端收到第 1 个 step 即开始播放，后续 step 入队。
6. 学生打断 → 前端本地暂停 → 问题（语音识别 / 文字 / 点选对象）→ QA 生成插讲 step → 播放 → 回到断点。
7. 讲解与反馈入库，供老师审阅和缓存复用。
