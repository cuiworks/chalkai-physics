# 03 讲解脚本格式（Lesson DSL）

讲解脚本是 LLM 与白板引擎之间的**唯一契约**。定义在 `packages/dsl`，用 zod 编写，前端、后端、校验器、提示词共用。

## 1. 设计原则
1. **语义优先**：LLM 描述“是什么”（斜面、物块、重力），引擎决定“画在哪”。
2. **引用而非坐标**：对象之间用 `id` 与锚点路径引用，如 `box.center`、`slope.surface`、`mg.tip`。
3. **讲稿与动作对齐**：讲稿 `say` 中插入 `[[cueId]]` 标记，动作通过 `cue` 绑定到该时刻。
4. **兜底原语**：图元库未覆盖时，可用 `core.*` 原语直接给坐标。
5. **可扩展**：`type` 由图元注册表动态决定，DSL 本身不枚举具体图元。

## 2. 结构

```ts
Lesson {
  id: string
  meta: {
    grade: "junior" | "senior"
    mode: "problem" | "concept"          // 讲题 / 讲知识点
    domains: string[]                    // ["mechanics"]
    knowledgePoints: string[]            // ["受力分析", "牛顿第二定律"]
    problem?: StructuredProblem          // 结构化题干（见 06）
    solution?: Solution                  // 校验后的解答（见 06）
  }
  board: BoardLayout
  steps: Step[]
}

BoardLayout {
  regions: {                             // 归一化坐标 0~1
    title:      Rect
    figure:     Rect                     // 情景图 / 受力图
    derivation: Rect                     // 公式推导
    notes?:     Rect                     // 结论、易错点
  }
  figureWorld?: { width: number; height: number }  // 图区世界坐标范围（米），可自动推断
}

Step {
  id: string
  phase: "read" | "model" | "analyze" | "equation" | "solve"
       | "check" | "summary" | "pitfall" | "checkpoint" | "qa"
  say: string                            // 内嵌 [[cueId]]
  actions: Action[]
  layer?: "main" | "qa"                  // 插讲放 qa 图层
}
```

## 3. 动作（Action）

所有动作共有字段：`cue?: string`（不填则在该 step 开始时执行）、`duration?: number`（秒，不填自适应）。

| op | 字段 | 说明 |
|---|---|---|
| `create` | `id, type, params, hidden?` | 创建图元；`hidden=true` 时只建不画，等 `draw` |
| `draw` | `target, parts?` | 笔画动画画出对象（可只画部分，如 `parts:["outline"]`） |
| `write` | `id, region, latex? / text?, align?` | 在分区中写公式或文字，自动排版下一行 |
| `highlight` | `target, color?` | 荧光笔底色 |
| `circle` | `target` | 手绘圈注 |
| `underline` | `target` | 手绘下划线 |
| `annotate` | `target, text / latex, side?` | 标注文字 / 角度 / 尺寸 |
| `update` | `target, params` | 修改图元参数（带过渡动画） |
| `animate` | `target, motion, duration` | 物理过程动画（见下） |
| `erase` | `target` | 擦除对象 |
| `clearRegion` | `region` | 擦掉一个分区（推导区写满时“擦黑板”） |
| `camera` | `focus? / zoom?` | 图区平移缩放到某对象 |
| `ask` | `question, choices?, answer?, explain?` | 检查点提问，暂停等待作答 |

### `animate.motion` 由解析解驱动
```ts
{ kind: "slide",      along: "slope", v0: 0, a: 2 }
{ kind: "projectile", v0: 10, angleDeg: 0, g: 9.8 }
{ kind: "circular",   center: "O.center", r: 2, omega: 1 }
{ kind: "path",       path: "traj1" }          // 沿已有轨迹
{ kind: "param",      param: "angle", from: 30, to: 45 }   // 参数扫描
```
可选 `show: ["trajectory", "velocity", "strobe"]` 叠加显示。

## 4. 锚点路径语法
```
<objectId>[.<anchor>]
box                 → 对象默认锚点（中心）
box.center | box.top | box.bottomContact
slope.surface       → 线（可作方向）
slope.normal        → 方向
slope.angle         → 角（用于 annotate / highlight）
mg.tip / mg.tail    → 力箭头的端点
eq3                 → write 生成的公式行
```
方向表达式：`down | up | left | right | <obj>.normal | <obj>.surface | -<dir> | angle(30)`。

## 5. 完整示例：斜面上静止的物块（高中）

```json
{
  "id": "incline-static-01",
  "meta": { "grade": "senior", "mode": "problem", "domains": ["mechanics"], "knowledgePoints": ["受力分析", "共点力平衡"] },
  "board": { "regions": {
    "title": {"x":0,"y":0,"w":1,"h":0.08},
    "figure": {"x":0,"y":0.08,"w":0.55,"h":0.92},
    "derivation": {"x":0.55,"y":0.08,"w":0.45,"h":0.92} } },
  "steps": [
    {
      "id": "s1", "phase": "model",
      "say": "先把情景画出来。[[c1]]这是一个倾角为θ的斜面，[[c2]]上面静止着一个质量为 m 的物块。",
      "actions": [
        {"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6,"angleLabel":"θ"},"hidden":true},
        {"op":"create","id":"box","type":"mech.block","params":{"on":"slope","at":0.6,"label":"m"},"hidden":true},
        {"op":"draw","target":"slope","cue":"c1"},
        {"op":"draw","target":"box","cue":"c2"}
      ]
    },
    {
      "id": "s2", "phase": "analyze",
      "say": "物块受三个力。重力竖直向下，[[g]]支持力垂直斜面向上，[[n]]静摩擦力沿斜面向上。[[f]]",
      "actions": [
        {"op":"create","id":"mg","type":"mech.force","params":{"on":"box","dir":"down","label":"mg","kind":"gravity"},"cue":"g"},
        {"op":"create","id":"N","type":"mech.force","params":{"on":"box","dir":"slope.normal","label":"N","kind":"normal"},"cue":"n"},
        {"op":"create","id":"f","type":"mech.force","params":{"on":"box","dir":"-slope.surface","label":"f","kind":"friction"},"cue":"f"}
      ]
    },
    {
      "id": "s3", "phase": "equation",
      "say": "把重力沿斜面和垂直斜面分解。[[d]]垂直斜面方向受力平衡，[[e1]]所以 N 等于 m g cos θ；[[e2]]沿斜面方向，f 等于 m g sin θ。",
      "actions": [
        {"op":"create","id":"mgD","type":"mech.forceDecompose","params":{"force":"mg","axes":"slope","labels":["mg\\sin\\theta","mg\\cos\\theta"]},"cue":"d"},
        {"op":"write","id":"eq1","region":"derivation","latex":"N = mg\\cos\\theta","cue":"e1"},
        {"op":"write","id":"eq2","region":"derivation","latex":"f = mg\\sin\\theta","cue":"e2"}
      ]
    },
    {
      "id": "s4", "phase": "checkpoint",
      "say": "考考你：如果斜面倾角变大，物块仍静止，摩擦力会怎么变？",
      "actions": [
        {"op":"ask","question":"倾角变大时静摩擦力？","choices":["变大","变小","不变"],"answer":0,
         "explain":"f = mg sinθ，θ 增大 sinθ 增大"}
      ]
    }
  ]
}
```

## 6. 校验规则（`validateLesson`）
1. zod 结构校验；`type` 必须已注册，`params` 通过该插件的 schema。
2. 所有引用（`on`、`target`、锚点、方向）必须指向**之前已创建**的对象与已声明的锚点。
3. `cue` 必须在 `say` 中出现且唯一；`say` 中多余的 cue 给出警告。
4. 年级检查：插件 `grade` 不包含当前年级时给出警告（如初中题用了正交分解）。
5. 场景求解成功（无循环依赖、几何可解）。
6. 出错信息结构化（`path` + `message`），直接回传给 LLM 修复。
