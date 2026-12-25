# 06 AI 编排（orchestrator）

## 1. 流水线

```mermaid
flowchart TD
    Q["题目: 文字 / 图片 + 年级"] --> Parse["Parser 识题<br/>视觉模型 / json_schema"]
    Parse --> Solve["Solver 解题<br/>深度思考模型 / json_schema"]
    Solve --> Verify["Verifier 复算<br/>mathjs + 单位检查"]
    Verify -- 不一致 --> Solve
    Verify --> Plan["Planner 教学大纲<br/>json_schema"]
    Plan --> Lect["Lecturer 逐步讲稿<br/>流式 NDJSON"]
    Lect --> Val["逐行校验 + 场景预求解"]
    Val -- 错误 --> Repair["Repair 修复单步"] --> Val
    Val --> Out["推送会话 → 语音合成"]
    Int["打断提问"] --> QA["QA 插讲<br/>流式 NDJSON"] --> Val
```

| Agent | 模型（环境变量） | 输出方式 | 职责 |
|---|---|---|---|
| Parser | `LLM_MODEL_VISION` | json_schema | 图片/文字 → 结构化题干 |
| Solver | `LLM_MODEL_SOLVER` | json_schema | 解题：方程、代入、答案 |
| Verifier | 无（代码） | — | 复算、单位、一致性 |
| Planner | `LLM_MODEL_LECTURER` | json_schema | 教学大纲、题型域、检查点 |
| Lecturer | `LLM_MODEL_LECTURER` | 流式 NDJSON | 逐步 `say + actions` |
| Repair | `LLM_MODEL_LECTURER` | json_schema | 修复单个不合法 step |
| QA | `LLM_MODEL_QA` | 流式 NDJSON | 打断后的插讲 step |

## 2. 数据结构

```ts
StructuredProblem {
  text: string                       // 规范化题干
  grade: "junior" | "senior"
  scenario: string                   // 情景描述（物体、接触、连接关系）
  givens: { symbol: string; value?: number; unit?: string; desc: string }[]
  unknowns: { symbol: string; unit?: string; desc: string }[]
  subQuestions: string[]             // (1)(2)(3)
  domains: string[]                  // 题型域
  knowledgePoints: string[]
  figureHint?: string                // 原题配图的文字描述
}

Solution {
  approach: string                   // 思路
  steps: {
    id: string
    reasoning: string                // 为什么这样做
    equations: string[]              // LaTeX，同时有 mathjs 可解析形式
    equationsExpr: string[]          // "N = m*g*cos(theta)"
  }[]
  answers: { subQuestion: number; symbol: string; expr: string; value?: number; unit?: string }[]
  pitfalls: string[]                 // 易错点
}

LessonPlan {
  domains: string[]                  // 决定注入哪些图元文档
  outline: { phase: Phase; goal: string; refSolutionStep?: string }[]
  checkpoints: { afterPhase: Phase; question: string }[]
  boardLayout: "figure-left" | "figure-top" | "derivation-only"
}
```

## 3. 校验与修复

### Verifier（解题校验）
1. 把 `givens` 数值代入 `equationsExpr`，用 mathjs 解出未知量，与 `answers.value` 比较（相对误差 < 1%）。
2. 单位检查：mathjs 单位系统推导答案单位。
3. 失败 → 把差异回传 Solver 重解，最多 2 次；仍失败则在讲解中标注“请老师确认”，并在审阅页标红。
4. 纯定性题（无数值）跳过数值复算，只做一致性检查。

### Lecturer 输出校验
- 每行一个 step，`validateLesson` 增量校验（见 03 第 6 节）。
- 板书一致性：`write` 的公式与 `Solution.equations` 做符号等价比对（mathjs 化简后比较），不一致给出警告并修复。
- 失败 → Repair：传入出错 step + 结构化错误 + 当前场景对象表，要求只返回修正后的这一步。

### 流式 NDJSON 解析
- 按换行切分；不完整行缓存；单行 JSON 解析失败 → Repair。
- 输出协议在提示词中规定：**每行一个完整 Step JSON，不加 Markdown 代码块**。

## 4. 提示词要点

### 年级画像
| | 初中 | 高中 |
|---|---|---|
| 用语 | 口语化、多用生活类比 | 规范术语 |
| 方法 | 二力平衡、杠杆、浮力、欧姆定律；不用三角函数分解 | 正交分解、牛顿定律、能量守恒、动量、电磁感应 |
| 图元 | 过滤 `grade` 不含 junior 的图元 | 全部 |
| 节奏 | 步骤更细、检查点更多 | 侧重思路与方法总结 |

### 讲解原则（写入 Lecturer 系统提示词）
1. 先画图再列式；每画一个力都说出施力物体和方向依据。
2. 每个方程说清“为什么能列这个式子”（依据哪条规律、哪个方向）。
3. 关键结论写到板书；单位不省略；最后回代检验、总结方法、点出易错点。
4. 每一步 `say` 控制在 1~3 句（约 15~60 字），动作 1~5 个，保证节奏。
5. **讲稿要便于朗读**：数字、符号写成读法（“三十度”“m g 乘 cos θ”），避免语音合成读错；公式只放在 `write` 里。
6. 只能使用“可用图元说明”中的 `type`；引用前必须先 `create`。

### 上下文注入
- 系统提示词：角色 + 原则 + 年级画像 + DSL 规则 + 输出协议。
- 动态部分：相关 pack 的图元文档 + 1~2 个同题型示例（`examples/lessons/`）+ 结构化题干 + 解答 + 大纲。

## 5. 插讲问答（QA）
- 输入：学生问题（文字 / 语音识别结果）、点选对象 id（可选）、当前步骤 id、已讲步骤摘要、白板对象表（id、type、label）、解答。
- 输出：1~3 个 `layer: "qa"` 的 step；可引用、高亮主线已有对象，也可在 qa 图层新建辅助图。
- 判断类型：追问理解 → 插讲；与本题无关 → 简短回应并引导回题目；发现讲解错误 → 承认、纠正并记录反馈。
- 结束语：“明白了吗？我们继续”，然后会话恢复主线。

## 6. 知识点讲解模式（concept）
同一流水线，跳过 Parser/Solver/Verifier，Planner 使用知识点模板：引入现象 → 概念定义 → 公式与物理意义 → 典型例子（可调用讲题流程）→ 常见误区 → 检查点。

## 7. 延迟目标
| 阶段 | 目标 |
|---|---|
| Parser + Solver + Verifier | 5~20s（深度思考），期间前端显示“正在读题/审题”并可先画出题目情景（Planner 提前输出 `model` 阶段） |
| 第一个 step 可播放 | Solver 完成后 < 3s |
| 打断后插讲开始播放 | < 3s |

优化：Parser 后并行启动“情景建模 step”生成（只画图不列式），解题完成前就开始讲“读题 + 画图”。
