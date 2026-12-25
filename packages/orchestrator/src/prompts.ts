import { z } from "zod";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import {
  PhaseSchema,
  SolutionSchema,
  StructuredProblemSchema,
  type Grade,
  type Solution,
  type Step,
  type StructuredProblem,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import type { FigureRegistry } from "@chalkai-physics/board-engine";

export const LessonPlanSchema = z.object({
  title: z.string(),
  domains: z.array(z.string()).default(["mechanics"]),
  boardLayout: z.enum(["figure-left", "figure-top", "derivation-only"]).default("figure-left"),
  outline: z
    .array(
      z.object({
        phase: PhaseSchema,
        goal: z.string(),
        refSolutionStep: z.string().optional(),
      })
    )
    .min(2),
  checkpoints: z
    .array(
      z.object({
        afterPhase: PhaseSchema,
        question: z.string(),
      })
    )
    .default([]),
});
export type LessonPlan = z.infer<typeof LessonPlanSchema>;

function gradePersona(grade: Grade): string {
  if (grade === "junior") {
    return [
      "目标学生：初中生（8-9年级）。",
      "- 用语亲切口语化，多用生活类比，节奏循序渐进。",
      "- 力学仅用二力平衡、杠杆平衡(F1L1=F2L2)、压强浮力、简单机械，禁止使用三角函数正交分解（sin/cos）。",
      "- 只使用支持 junior 年级的图元。",
    ].join("\n");
  }
  return [
    "目标学生：高中生（高一至高三）。",
    "- 用语准确规范，讲清物理模型、受力分析顺序（一重二弹三摩擦）、正交分解、牛顿定律或能量守恒。",
    "- 每列一个方程必须说清研究对象、方向和依据的物理规律，最后总结方法与高频易错点。",
  ].join("\n");
}

type PromptContext =
  | "solver"
  | "planner"
  | "lecturer"
  | "concept-planner"
  | "concept-lecturer"
  | "qa";

export function studentLevelPersona(
  level: StudentLevel = "standard",
  context: PromptContext = "lecturer"
): string {
  if (level === "basic") {
    const common = [
      "学生水平：基础薄弱（核心目标是“彻底听懂、不跳步”）。",
      "- 语言直白亲切，先给生活类比和物理直觉，再引出公式；出现新符号或术语时口头解释它的含义。",
      "- 绝不假设学生已经记住推导结论，把容易卡壳的前置概念（例如力的方向判定、正交分解为什么乘 sin/cos、单位换算）顺带讲透。",
    ];
    const specific: Record<PromptContext, string[]> = {
      solver: [
        "- 解题 steps 要拆得更细：每个物理定律的列式、已知数代入、最终化简分别说清，reasoning 用通俗易懂的语言讲清“为什么这一步用这个公式”。",
        "- pitfalls 重点提醒基础容易踩的坑（漏画力、方向画反、单位没统一、sin/cos 搞混等）。",
      ],
      planner: [
        "- 控制总步数在 7~9 步，把难懂环节拆开讲：先建立情景直觉，再逐个画图分析，把“列公式”和“代入数字计算”分成独立步骤，每步只解决一个小问题。",
        "- checkpoints 设为确认基础理解的小问题（如受力方向、规律识别），帮助学生跟上并建立信心。",
      ],
      lecturer: [
        "- 每步聚焦 1 个小问题，讲稿可放宽至 30~80 字、1~3 个动作，节奏舒缓，多用“你可以想象成……”“之所以这样是因为……”来过渡。",
        "- 右侧 derivation 推导区把“公式 → 代入已知数 → 算出结果”完整写清，不要跳过中间代数变形。",
        "- ask 提问难度适中偏基础，解析要温和鼓励并点透原因。",
      ],
      "concept-planner": [
        "- 控制总步数在 6~8 步，强化“生活现象直觉 → 慢步拆解概念含义 → 公式里每个字母的意思 → 一个最简单的具体数字小例子 → 基础误区辨析 → 基础概念小测”。",
      ],
      "concept-lecturer": [
        "- 每步 30~80 字，多举日常身边例子，把公式中每个字母的物理意义以及“谁变大谁跟着变大/变小”讲明白，让零基础学生也能一次听懂。",
      ],
      qa: [
        "- 切忌直接复读原公式！先用一句生活类比或更基础的前置常识打通直觉，再一步步指回白板上的图或式子，每步 30~85 字，语气温和耐心。",
      ],
    };
    return [...common, ...specific[context]].join("\n");
  }

  if (level === "advanced") {
    const common = [
      "学生水平：基础扎实（核心目标是“抓物理本质、提炼模型与变式迁移”）。",
      "- 表达凝练高效，跳过基础名词科普和琐碎的四则算术过程，直击核心物理规律、方法选择依据与临界/守恒思想。",
    ];
    const specific: Record<PromptContext, string[]> = {
      solver: [
        "- approach 中点明该题的物理模型本质与方法选择优势（如整体法/隔离法、受力平衡对称性、能量/动量视角或图像面积法）。",
        "- pitfalls 聚焦隐含条件、临界状态判定和公式适用边界。",
      ],
      planner: [
        "- 控制总步数在 4~6 步，压缩常规代入计算步骤，把篇幅留给“模型切入点/关键方程”与“临界或变式拓展（例如某参数变化会如何影响结果）”。",
        "- checkpoints 设为变式推理或临界条件判断思考题。",
      ],
      lecturer: [
        "- 每步讲稿紧凑精炼（20~60 字），不啰嗦基础常识，重点讲透“为什么这样切入”“哪些条件最关键”，并在收尾或 pitfall 处点出条件变化后的变式结论。",
        "- 推导区突出核心方程与巧妙化简，不必展开机械算术步骤。",
        "- ask 提问偏向临界分析、参数变化趋势或易混模型辨析。",
      ],
      "concept-planner": [
        "- 控制总步数在 4~6 步，快速建立严谨定义与公式后，重点剖析物理本质、适用条件边界、与相近规律的联系及压轴高频易错点。",
      ],
      "concept-lecturer": [
        "- 每步 25~65 字，信息密度高，讲透核心规律的因果关系、适用前提、极限情形及综合题常见陷阱。",
      ],
      qa: [
        "- 直接切入物理原理与本质，可顺带用极限情形、对称性或反例帮学生彻底打通，每步 25~70 字，简明深刻。",
      ],
    };
    return [...common, ...specific[context]].join("\n");
  }

  // standard
  const common = [
    "学生水平：中等巩固（核心目标是“思路清晰、方法规范、兼顾听懂与提分”）。",
    "- 节奏适中，兼顾直观理解与物理表述规范，讲清每一步的物理依据。",
  ];
  const specific: Record<PromptContext, string[]> = {
    solver: ["- 按标准课堂规范逐步推演，pitfalls 聚焦常规考试高频丢分点。"],
    planner: ["- 控制总步数在 5~8 步，结构完整（读题建模 → 分析列式 → 求解检验 → 小测与易错点）。"],
    lecturer: ["- 每步 20~65 字、1~4 个动作，口语自然流畅，公式推导清晰规范。"],
    "concept-planner": ["- 控制总步数在 5~7 步，覆盖引入、模型、定义公式、典型分析、常见误区与概念小测。"],
    "concept-lecturer": ["- 每步 25~65 字，边指图边讲清定义、公式意义与常规误区。"],
    qa: ["- 简洁清晰回应疑惑，结合白板对象讲清依据，每步 25~70 字。"],
  };
  return [...common, ...specific[context]].join("\n");
}

export function buildParserMessages(input: {
  text?: string;
  imageBase64?: string;
  grade: Grade;
}): ChatCompletionMessageParam[] {
  const sys = `你是中学物理审题与识题助手。将用户输入的物理题（文字或题目照片/截图）整理为结构化 JSON，严格返回单个 JSON 对象，字段如下：
{
  "text": "完整且准确转录的题干（保留全部数字、单位、符号和小题号）",
  "grade": "${input.grade}",
  "scenario": "物理情景简述（物体、支撑面、轨迹、图像特征或连接关系）",
  "givens": [{"symbol": "m", "value": 2, "unit": "kg", "desc": "物块质量"}],
  "unknowns": [{"symbol": "N", "unit": "N", "desc": "支持力"}],
  "subQuestions": ["第1问"],
  "domains": ["mechanics" | "kinematics" | "electricity" | "electromagnetism" | "optics" | "thermal-waves"（按题型选1~2个）],
  "knowledgePoints": ["受力分析", "共点力平衡"],
  "figureHint": "如原题图片中含有配图（斜面、滑轮、v-t图、平抛图等），详细描述图中角度、坐标数值、标注和方向"
}
注意：givens[].value 仅在已知量是纯数字时填 JSON number（如 2、30、0.5），若是字母/分数/文字（如 "静止"、"2m"、"√3/2"）请省略 value 字段，把说明写在 desc 中；如果图片里包含手写笔记或涂改，忽略无关涂鸦只提取原题；只返回 JSON，不要加多余解释。`;

  if (input.imageBase64) {
    return [
      { role: "system", content: sys },
      {
        role: "user",
        content: [
          { type: "text", text: input.text || "请识别图片中的物理题并输出结构化 JSON。" },
          { type: "image_url", image_url: { url: input.imageBase64 } },
        ],
      },
    ];
  }

  return [
    { role: "system", content: sys },
    { role: "user", content: input.text ?? "" },
  ];
}

export const DirectImageSolveSchema = SolutionSchema.extend({
  scenario: z.string().default(""),
  givens: StructuredProblemSchema.shape.givens,
  unknowns: StructuredProblemSchema.shape.unknowns,
  subQuestions: StructuredProblemSchema.shape.subQuestions,
  domains: StructuredProblemSchema.shape.domains,
  knowledgePoints: StructuredProblemSchema.shape.knowledgePoints,
  figureHint: StructuredProblemSchema.shape.figureHint,
});
export type DirectImageSolve = z.infer<typeof DirectImageSolveSchema>;

function formatProblemForPrompt(problem: StructuredProblem): string {
  if (problem.text.trim().length > 0) {
    return JSON.stringify(problem);
  }
  const { text: _omitted, ...rest } = problem;
  return JSON.stringify(rest);
}

export function buildDirectImageSolverMessages(
  input: {
    text?: string;
    imageBase64: string;
    grade: Grade;
  },
  previousDiscrepancies?: string[],
  studentLevel: StudentLevel = "standard"
): ChatCompletionMessageParam[] {
  const retryNote =
    previousDiscrepancies && previousDiscrepancies.length > 0
      ? `\n\n【重要：上一次解答数值复算发现错误，请重新核对原图条件并修正】\n${previousDiscrepancies.join("\n")}`
      : "";
  const extraText = input.text?.trim()
    ? `用户补充说明：${input.text.trim()}\n请直接看图并结合补充说明完成解题。`
    : "请直接看图片中的物理题完成求解，无需抄录原题全文。";

  return [
    {
      role: "system",
      content: `你是资深中学物理名师。请直接观察图片中的物理题（如含手写笔记或涂改，忽略无关涂鸦只看原题），无需逐字转录整段题干，直接完成物理建模、严谨推导并输出单个 JSON 对象：
${gradePersona(input.grade)}
${studentLevelPersona(studentLevel, "solver")}

严格输出单个 JSON 对象：
{
  "scenario": "一句话概括物理情景（物体、支撑面、电路/轨迹或连接关系）",
  "givens": [{"symbol": "m", "value": 2, "unit": "kg", "desc": "物块质量"}],
  "unknowns": [{"symbol": "N", "unit": "N", "desc": "支持力"}],
  "subQuestions": ["第1问"],
  "domains": ["mechanics" | "kinematics" | "electricity" | "electromagnetism" | "optics" | "thermal-waves"（按题型选1~2个）],
  "knowledgePoints": ["受力分析", "共点力平衡"],
  "figureHint": "如原题图片中含有配图（斜面、滑轮、v-t图、平抛图、电路等），简明给出关键角度、尺寸、坐标数值、标注和方向供白板绘图",
  "approach": "核心解题思路（2-3句话）",
  "steps": [
    {
      "id": "sol1",
      "reasoning": "这一步的物理依据",
      "equations": ["N = mg\\\\cos\\\\theta"],
      "equationsExpr": ["N = m * g * cos(theta)"]
    }
  ],
  "answers": [
    {"subQuestion": 1, "kind": "numeric", "symbol": "N", "expr": "m * g * cos(theta)", "value": 17.32, "unit": "N"}
  ],
  "pitfalls": ["学生常见易错点1"]
}

注意：
- givens[].value 仅在已知量是纯数字时填 JSON number（如 2、30、0.5），若是字母/分数/文字请省略 value 字段并把说明写在 desc 中。
- equationsExpr（供 mathjs 数值复算）使用纯 ASCII 赋值表达式（如 "N = m * g * cos(theta)"、"f = mu * N"），希腊字母写 theta / mu / alpha，乘号必须显式写 *，除法用 /；不要在 equationsExpr 里写选择题选项编号（如 B = 2）。
- answers 格式按题型区分：
  * 计算题：填 "kind": "numeric"，answers.value 填算出的准确数字（小数保留 3-4 位），带 unit；
  * 选择题（单选/多选）：填 "kind": "choice", "symbol": "答案", "expr": "BD"（单选如 "C"，多选如 "BD"），**省略 value 和 unit，严禁把选项字母编成数字（如 B=2、D=4 或 value=1）**；
  * 定性/结论/证明题：填 "kind": "text", "symbol": "结论", "expr": "简明结论"，省略 value 和 unit。
- 只返回 JSON，不要加多余解释。`,
    },
    {
      role: "user",
      content: [
        { type: "text", text: `${extraText}${retryNote}` },
        { type: "image_url", image_url: { url: input.imageBase64 } },
      ],
    },
  ];
}

export function buildSolverMessages(
  problem: StructuredProblem,
  previousDiscrepancies?: string[],
  studentLevel: StudentLevel = "standard"
): ChatCompletionMessageParam[] {
  const retryNote =
    previousDiscrepancies && previousDiscrepancies.length > 0
      ? `\n\n【重要：上一次解答数值复算发现错误，请重新检查并修正】\n${previousDiscrepancies.join("\n")}`
      : "";

  return [
    {
      role: "system",
      content: `你是资深中学物理名师，负责严谨解题并输出结构化 JSON。
${gradePersona(problem.grade)}
${studentLevelPersona(studentLevel, "solver")}

严格输出单个 JSON 对象：
{
  "approach": "核心解题思路（2-3句话）",
  "steps": [
    {
      "id": "sol1",
      "reasoning": "这一步的物理依据",
      "equations": ["N = mg\\\\cos\\\\theta"],
      "equationsExpr": ["N = m * g * cos(theta)"]
    }
  ],
  "answers": [
    {"subQuestion": 1, "kind": "numeric", "symbol": "N", "expr": "m * g * cos(theta)", "value": 17.32, "unit": "N"}
  ],
  "pitfalls": ["学生常见易错点1"]
}

关于 equationsExpr（供 mathjs 数值复算）：
- 使用纯 ASCII 赋值表达式（如 "N = m * g * cos(theta)"、"f = mu * N"、"a = (m * g * sin(theta) - f) / m"）。
- 希腊字母写 theta / mu / alpha，乘号必须显式写 *，除法用 /；不要在 equationsExpr 中写选择题选项编号。
- answers 按题型填写：计算题填 "kind": "numeric" 且给出准确数字 value 与 unit；选择题（单选/多选）填 "kind": "choice", "symbol": "答案", "expr": "BD"（单选填 "C"），省略 value 和 unit，严禁把选项字母编成数字（如 B=2、D=4）；定性结论题填 "kind": "text", "symbol": "结论", "expr": "..." 且省略 value。只返回 JSON。`,
    },
    {
      role: "user",
      content: `请解以下物理题：\n${JSON.stringify(problem, null, 2)}${retryNote}`,
    },
  ];
}

export function buildPlannerMessages(
  problem: StructuredProblem,
  solution: Solution,
  studentLevel: StudentLevel = "standard"
): ChatCompletionMessageParam[] {
  const stepRangeHint =
    studentLevel === "basic"
      ? "7~9 步"
      : studentLevel === "advanced"
        ? "4~6 步"
        : "5~8 步";

  return [
    {
      role: "system",
      content: `你是物理教学设计师。根据题目、解答和学生水平，规划一节“边画边讲”的微课大纲，返回单个 JSON 对象：
${gradePersona(problem.grade)}
${studentLevelPersona(studentLevel, "planner")}

{
  "title": "简短标题（如 高中物理 · 斜面静止物块受力分析）",
  "domains": ["mechanics"],
  "boardLayout": "figure-left",
  "outline": [
    {"phase": "read", "goal": "提取已知量"},
    {"phase": "model", "goal": "画斜面和物块"},
    {"phase": "analyze", "goal": "受力分析与正交分解"},
    {"phase": "equation", "goal": "列平衡/牛顿方程"},
    {"phase": "solve", "goal": "代入求解并圈出答案"},
    {"phase": "checkpoint", "goal": "提一个小问题检查理解"},
    {"phase": "pitfall", "goal": "总结易错点"}
  ],
  "checkpoints": [{"afterPhase": "solve", "question": "检查点问题"}]
}
phase 只能取：read, model, analyze, equation, solve, check, summary, pitfall, checkpoint。控制总步数在 ${stepRangeHint}。只返回 JSON。`,
    },
    {
      role: "user",
      content: `题目：${formatProblemForPrompt(problem)}\n解答：${JSON.stringify(solution)}`,
    },
  ];
}

const FEW_SHOT_NDJSON = `{"id":"s1","phase":"model","say":"先把物理情景画出来。[[c1]]画一个倾角三十度的斜面，[[c2]]上面放质量为 m 的物块。","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6,"angleLabel":"\\\\theta=30^\\\\circ"},"hidden":true},{"op":"create","id":"box","type":"mech.block","params":{"on":"slope","at":0.58,"label":"m"},"hidden":true},{"op":"draw","target":"slope","cue":"c1"},{"op":"draw","target":"box","cue":"c2"}]}
{"id":"s2","phase":"analyze","say":"物块受三个力：[[g]]竖直向下的重力 mg，[[n]]垂直斜面向上的支持力 N，[[f]]沿斜面向上的静摩擦力 f。","actions":[{"op":"create","id":"mg","type":"mech.force","params":{"on":"box","dir":"down","label":"mg","kind":"gravity","length":2.0},"cue":"g"},{"op":"create","id":"N","type":"mech.force","params":{"on":"box","dir":"slope.normal","label":"N","kind":"normal","length":1.75},"cue":"n"},{"op":"create","id":"f","type":"mech.force","params":{"on":"box","dir":"slope.up","label":"f","kind":"friction","length":1.3},"cue":"f"}]}
{"id":"s3","phase":"equation","say":"结合受力图列出平衡方程：[[e1]]支持力 N 等于 mg cos θ，[[e2]]摩擦力 f 等于 mg sin θ。","actions":[{"op":"write","id":"eq1","region":"derivation","latex":"N = mg\\\\cos\\\\theta","color":"normal","cue":"e1"},{"op":"focus","targets":["N","eq1"],"cue":"e1"},{"op":"write","id":"eq2","region":"derivation","latex":"f = mg\\\\sin\\\\theta","color":"friction","cue":"e2"},{"op":"indicate","target":"f","color":"friction","cue":"e2"},{"op":"emphasize","target":"eq2","style":"bar","color":"elastic","cue":"e2"}]}`;

export function buildLecturerMessages(params: {
  problem: StructuredProblem;
  solution: Solution;
  plan: LessonPlan;
  registry: FigureRegistry;
  studentLevel?: StudentLevel;
}): ChatCompletionMessageParam[] {
  const level = params.studentLevel ?? "standard";
  const knownDomains = [
    "mechanics",
    "kinematics",
    "electricity",
    "electromagnetism",
    "optics",
    "thermal-waves",
  ];
  const selected = params.plan.domains.filter((d) => knownDomains.includes(d));
  const packs = Array.from(
    new Set(["core", ...(selected.length > 0 ? selected : ["mechanics", "kinematics"])])
  );
  const figureDoc = params.registry.promptDoc({ packs, grade: params.problem.grade });

  return [
    {
      role: "system",
      content: `你是边画边讲的物理老师。请严格按 **NDJSON 格式（每行一个完整的 Step JSON 对象）** 流式输出整节讲解，不要输出 Markdown 代码块标记，也不要输出外层数组括号。

${gradePersona(params.problem.grade)}
${studentLevelPersona(level, "lecturer")}

## Step JSON 格式
{"id":"s1","phase":"model","say":"讲稿，含[[c1]]标记","actions":[...]}

可用 action op：
- create: {"op":"create","id":"唯一id","type":"图元type","params":{...},"hidden":true/false,"cue":"可选"}
- draw: {"op":"draw","target":"已创建的id","cue":"c1"}
- write: {"op":"write","id":"唯一id","region":"derivation","latex":"LaTeX公式" 或 "text":"中文结论","color":"ink|gravity|normal|friction|tension|elastic|applied|acceleration|aux","cue":"c1"}
- focus（聚光灯聚焦，**引导视线首选**）: {"op":"focus","targets":["图元id","公式id"],"cue":"c1"} — 保持目标全亮并柔和压暗其他内容（支持“图 + 公式”联动聚焦，切到下一步自动恢复，绝不遮挡画面）
- indicate（瞬时矢量发光脉冲）: {"op":"indicate","target":"已创建的id","color":"elastic|applied|...","cue":"c1"} — 让目标线条或公式短暂发光轻弹后自动复原，适合讲到某个力、光线或式子时轻点提示
- emphasize（持久粉笔划重点，**整节课限 1~2 处**）: {"op":"emphasize","target":"核心公式id","style":"box|bar|double-underline","color":"elastic","cue":"c1"} — 仅用于最终答案或核心定律，用无遮挡粉笔框/左竖条/双下划线强调
- circle / underline / annotate: {"op":"circle","target":"已创建的id","color":"...","cue":"c1"}（禁止使用半透明色块式的 highlight，优先用 focus / indicate / emphasize）
- clearRegion / erase（换图清场）: {"op":"clearRegion","region":"figure"} 或 {"op":"erase","target":"旧图元id"} — 要在图区画第二张独立示意图（如切换电路图、光路图或坐标图像）前，**必须先清空图区或擦除旧图**，严禁直接重叠在旧图上
- animate: {"op":"animate","target":"box","motion":{"kind":"slide","along":"slope","v0":0,"a":2,"fromAt":0.72,"toAt":0.28},"duration":2.2,"cue":"c1"}
- ask: {"op":"ask","question":"问题","choices":["选项A","选项B","选项C"],"answer":0,"explain":"解析","cue":"q"}

## 硬性规则
1. **先建后用**：任何 draw / force(on) / focus / indicate / emphasize / circle / underline 引用的对象 id 必须在当前或之前的动作中已 create/write（若本步新 write 的公式要立刻 focus/emphasize，write 必须排在前面）。
2. **cue 一一对应**：action.cue 必须与本步 say 中的 [[cueId]] 完全一致，且同一步内 cueId 不重复。
3. **讲稿口语化**：say 写成朗读友好的口语（如“三十度”“m g 乘 cos θ”），篇幅与节奏严格遵循上述学生水平要求。
4. **公式一致**：write 写的公式与数字必须与给出的 Solution 完全一致，LaTeX 反斜杠在 JSON 中双写（\\\\cos、\\\\frac）。
5. **只用下面注册过的图元 type**，不要编造不存在的 type。
6. **图区严禁重叠与堆字**：
   - 严禁把两张独立完整图元（如两个 \`elec.circuit\`、\`opt.lens\`、\`opt.rayDiagram\`、\`kin.graph\`，或电路图叠在水管类比图上）画在相同默认坐标上；换场景前**必须先发 \`{"op":"clearRegion","region":"figure"}\` 或 \`{"op":"erase","target":"旧图id"}\`**，如需同屏对比则显式错开 \`origin\`。
   - \`mech.block\` / \`mech.ball\` / \`mech.cart\` 的 \`label\` 只写简短符号（如 \`m\`、\`A\`、\`ab\`，不超过 3 字符）；所有公式、解释句、易错点结论一律用 \`write\` 写到右侧 \`derivation\` 区，**严禁用 \`core.text\` / \`core.latex\` 往图区堆大段文字或公式**。
7. **选择题话术收尾**：包含 \`ask\` 动作的步骤，必须把提问话术放在本步 \`say\` 的末尾（对应 \`[[q]]\` 放在提问说完后的句末），不要在提问之后紧接着剧透答案或拼接后续总结；系统会在本步整段语音播完后再弹出选择题，答案解析和总结请留到 \`explain\` 字段或下一步。

${figureDoc}

## 输出示例（每行一个 Step JSON，无多余文本）
${FEW_SHOT_NDJSON}`,
    },
    {
      role: "user",
      content: `请根据以下信息，逐行输出 NDJSON 讲解步骤（共 ${params.plan.outline.length} 步左右）：
题目：${formatProblemForPrompt(params.problem)}
解答：${JSON.stringify(params.solution)}
大纲：${JSON.stringify(params.plan)}`,
    },
  ];
}

export function buildRepairMessages(params: {
  badRaw: string;
  errors: string[];
  knownObjects: string[];
  grade: Grade;
  studentLevel?: StudentLevel;
}): ChatCompletionMessageParam[] {
  return [
    {
      role: "system",
      content: `你是物理白板 DSL 修复器。下面这一步 Step JSON 校验失败，请修复并只返回修复后的单个合法 Step JSON 对象（无 Markdown 代码块）。
已知在前面步骤已创建的对象 id：[${params.knownObjects.join(", ")}]
年级：${params.grade}
学生水平：${params.studentLevel ?? "standard"}
必须解决所有报错，同时保留原教学意图与针对该学生水平的讲解口吻。`,
    },
    {
      role: "user",
      content: `原始 Step：\n${params.badRaw}\n\n报错列表：\n${params.errors.map((e) => `- ${e}`).join("\n")}`,
    },
  ];
}

export function buildQaMessages(params: {
  question: string;
  objectId?: string;
  currentStepId?: string;
  problemText: string;
  solution?: Solution;
  spokenSummary: string;
  knownObjects: { id: string; type: string }[];
  grade: Grade;
  studentLevel?: StudentLevel;
}): ChatCompletionMessageParam[] {
  const level = params.studentLevel ?? "standard";
  const exampleTarget = params.objectId || params.knownObjects[0]?.id || "obj1";
  return [
    {
      role: "system",
      content: `学生正在听物理题讲解时打断提问。请你作为老师清晰地解答（1~2 个 Step），以 **NDJSON 格式（每行一个完整的单行 JSON 对象，不要换行格式化，不要 Markdown 代码块）** 输出。
${gradePersona(params.grade)}
${studentLevelPersona(level, "qa")}

## 必填 Step JSON 格式（每行一个）
{"id":"qa1","phase":"qa","layer":"qa","say":"[[c1]]讲稿内容……明白了吗？我们继续讲。","actions":[{"op":"focus","targets":["${exampleTarget}"],"cue":"c1"},{"op":"indicate","target":"${exampleTarget}","color":"applied","cue":"c1"},{"op":"annotate","target":"${exampleTarget}","text":"简短标注","side":"top","color":"applied","cue":"c1"}]}

可用 action（仅允许引用已有对象 id，不要 create 主图）：
- {"op":"focus","targets":["对象id1","对象id2"],"cue":"可选"}（聚光灯聚焦目标，压暗其余无关内容，首选）
- {"op":"indicate","target":"对象id","color":"elastic|applied|gravity|normal|friction|electric|magnetic|velocity|acceleration|aux","cue":"可选"}（瞬时发光脉冲提示）
- {"op":"emphasize","target":"对象id","style":"box|bar|double-underline","color":"elastic|applied|...","cue":"可选"}
- {"op":"circle","target":"对象id","color":"applied|gravity|...","cue":"可选"}
- {"op":"underline","target":"对象id","color":"applied|gravity|...","cue":"可选"}
- {"op":"annotate","target":"对象id","text":"简短中文或数值","side":"top|bottom|left|right|auto","color":"applied|...","cue":"可选"}

规则：
- 必须包含字段：id（如 "qa1"）、phase（固定 "qa"）、layer（固定 "qa"）、say（口语解答）、actions（数组，可为空 []）。
- 已有白板对象：${JSON.stringify(params.knownObjects)}
- 紧扣原题与已有解答直接回答学生的具体疑问（如求某段距离、某点数值或物理原因，要给出明确结论与推导），最后加一句“明白了吗？我们继续讲。”
- 只输出单行 NDJSON，不要输出多余说明或 Markdown 代码块。`,
    },
    {
      role: "user",
      content: `题目：${params.problemText}
解答参考：${params.solution ? JSON.stringify(params.solution) : "无"}
当前讲到步骤：${params.currentStepId ?? "未知"}
已讲内容：${params.spokenSummary}
${params.objectId ? `学生点选了白板上的对象：${params.objectId}` : ""}
学生提问：${params.question}`,
    },
  ];
}

export const ConceptPlanSchema = z.object({
  title: z.string(),
  domains: z.array(z.string()).default(["mechanics"]),
  knowledgePoints: z.array(z.string()).default([]),
  conceptSummary: z.string(),
  keyFormulas: z.array(z.string()).default([]),
  commonMisconceptions: z.array(z.string()).default([]),
  outline: z
    .array(
      z.object({
        phase: PhaseSchema,
        goal: z.string(),
      })
    )
    .min(3),
});
export type ConceptPlan = z.infer<typeof ConceptPlanSchema>;

export function buildConceptPlanMessages(
  topic: string,
  grade: Grade,
  studentLevel: StudentLevel = "standard"
): ChatCompletionMessageParam[] {
  const stepRangeHint =
    studentLevel === "basic"
      ? "6~8 步"
      : studentLevel === "advanced"
        ? "4~6 步"
        : "5~7 步";

  return [
    {
      role: "system",
      content: `你是资深中学物理名师，正在设计一节“边画边讲”的**物理知识点精讲微课**（不是解题，是系统讲透一个概念/规律）。
${gradePersona(grade)}
${studentLevelPersona(studentLevel, "concept-planner")}

请严格输出单个 JSON 对象：
{
  "title": "如：高中物理知识点 · 牛顿第二定律",
  "domains": ["mechanics" | "kinematics" | "electricity" | "electromagnetism" | "optics" | "thermal-waves"],
  "knowledgePoints": ["核心知识点1", "核心知识点2"],
  "conceptSummary": "2~3句话概括本质物理意义",
  "keyFormulas": ["F_{\\\\text{合}} = ma"],
  "commonMisconceptions": ["常见误区1"],
  "outline": [
    {"phase": "read", "goal": "生活现象引入，建立直觉"},
    {"phase": "model", "goal": "画出典型物理模型示意图"},
    {"phase": "equation", "goal": "引出核心定义、公式与物理意义"},
    {"phase": "analyze", "goal": "结合图示讲解关键性质或典型例子"},
    {"phase": "pitfall", "goal": "辨析高频常见误区"},
    {"phase": "checkpoint", "goal": "一道概念辨析小问题检查掌握"}
  ]
}
控制总步数在 ${stepRangeHint}。只返回 JSON。`,
    },
    { role: "user", content: `请为以下物理知识点设计微课大纲：${topic}` },
  ];
}

export function buildConceptLecturerMessages(params: {
  topic: string;
  grade: Grade;
  plan: ConceptPlan;
  registry: FigureRegistry;
  studentLevel?: StudentLevel;
}): ChatCompletionMessageParam[] {
  const level = params.studentLevel ?? "standard";
  const knownDomains = [
    "mechanics",
    "kinematics",
    "electricity",
    "electromagnetism",
    "optics",
    "thermal-waves",
  ];
  const selected = params.plan.domains.filter((d) => knownDomains.includes(d));
  const packs = Array.from(
    new Set(["core", ...(selected.length > 0 ? selected : ["mechanics"])])
  );
  const figureDoc = params.registry.promptDoc({ packs, grade: params.grade });

  return [
    {
      role: "system",
      content: `你是边画边讲的中学物理老师。请按 **NDJSON 格式（每行一个完整 Step JSON，不加 Markdown 代码块）** 流式输出这节知识点讲解课。

${gradePersona(params.grade)}
${studentLevelPersona(level, "concept-lecturer")}

## Step JSON 格式与规则
- 每行一个 JSON：{"id":"s1","phase":"read|model|equation|analyze|summary|pitfall|checkpoint","say":"口语讲稿含[[c1]]","actions":[...]}
- 先用图元画出一个典型模型，再边指图边讲定义、公式、性质和易错点，最后加一个 \`ask\` 概念辨析小问题；包含 \`ask\` 的步骤把提问话术放在句末且不要在本步 \`say\` 中剧透答案，\`[[q]]\` 放在句尾（系统会在本步语音播完后再弹出选择题）。
- \`ask\` 动作必填完整字段（字段名固定为 \`choices\` / \`answer\` / \`explain\`，不要写成 \`options\`）：
  \`{"op":"ask","question":"问题","choices":["选项A","选项B","选项C"],"answer":0,"explain":"简明解析","cue":"q"}\`（\`choices\` 至少 2~4 个选项，\`answer\` 为 0 开始的正确选项下标）。
- 注意力引导优先用 **\`focus\`**（\`{"op":"focus","targets":["图元id","公式id"],"cue":"c1"}\`，聚光灯聚焦目标并自动压暗其他内容，下一步自动恢复）与 **\`indicate\`**（\`{"op":"indicate","target":"对象id","color":"elastic","cue":"c1"}\`，短暂矢量发光轻弹）；仅对全课 1~2 个最核心定律/结论用 **\`emphasize\`**（\`{"op":"emphasize","target":"公式id","style":"box|bar|double-underline","color":"elastic","cue":"c1"}\`）。**禁止使用 \`highlight\` 叠黄块遮挡画面**。
- **图区换场景必须先清图（严禁叠图）**：如果在引入、模型或分析阶段需要切换不同的示意图（例如从水管类比切换到 \`elec.circuit\`，或从一个电路图换到另一个电路图/图像），**必须在创建新图前加 \`{"op":"clearRegion","region":"figure"}\` 或 \`{"op":"erase","target":"旧图id"}\`**；若需两张图同屏并列对比，必须显式设置互不重叠的 \`origin\` 坐标。
- 所有 target/on/targets 引用必须在前面或本步更靠前的动作中已 create/write；cue 必须在 say 中唯一存在。
- 讲稿写成便于朗读的口语，篇幅与深度严格遵循上述学生水平要求；LaTeX 反斜杠在 JSON 中双写。
- **图区严禁堆文字和公式**：所有公式、概念定义、易错点结论一律用 \`write\` 写到右侧 \`derivation\` 区，不要用 \`core.text\` / \`core.latex\` 覆盖在图区模型上；图区物体（\`mech.block\`/\`mech.ball\`/\`mech.cart\`）的 \`label\` 只写简短符号（如 \`m\`、\`A\`）。

${figureDoc}`,
    },
    {
      role: "user",
      content: `知识点主题：${params.topic}\n教学大纲：${JSON.stringify(params.plan)}`,
    },
  ];
}

export type { Step };
