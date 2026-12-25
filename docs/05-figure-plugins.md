# 05 图元插件

**新增题型 = 新增插件文件**，不改引擎和 Agent。提示词中的“可用图元说明”和校验器都从注册表自动生成。

## 1. 插件接口

```ts
export interface FigurePlugin<P> {
  type: string;                    // 命名空间.名称，如 "mech.incline"
  pack: string;                    // "mechanics"
  grade: ("junior" | "senior")[];
  params: z.ZodType<P>;            // 参数 schema（带 .describe() 说明，用于生成提示词）
  doc: {
    summary: string;               // 一句话：这是什么、何时用
    example: object;               // 一个 create 动作示例
    anchors: Record<string, string>;  // 锚点说明
    notes?: string;                // 易错提示（给 LLM）
  };
  resolve(params: P, ctx: SceneCtx): Geometry;
  anchors(geo: Geometry): Record<string, Anchor>;   // point | line | direction | angle
  parts(geo: Geometry): DrawPart[];                // 绘制顺序
  hitArea?(geo: Geometry): Shape;                  // 点选命中区域
}

export interface DrawPart {
  name: string;                    // "outline" | "hatch" | "label" ...
  kind: "stroke" | "fill" | "text" | "latex";
  geometry: Path | Text | Latex;
  style?: StyleRef;                // 语义颜色，如 "gravity"
  defaultDuration?: number;
}
```

## 2. 插件示例：`mech.force`

```ts
export const force: FigurePlugin<ForceParams> = {
  type: "mech.force",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().describe("受力物体 id"),
    at: z.string().optional().describe("作用点锚点，默认物体重心；摩擦力/支持力默认接触面中点"),
    dir: Direction.describe("方向：down/up/left/right/<obj>.normal/<obj>.surface/-<dir>/angle(deg)"),
    label: z.string().describe("LaTeX 标签，如 mg、F_N"),
    kind: z.enum(["gravity","normal","friction","tension","elastic","applied","electric","magnetic","other"]),
    magnitude: z.number().optional().describe("相对大小，用于箭头长度比例"),
  }),
  doc: {
    summary: "力的示意图（带箭头和标签）",
    example: { op: "create", id: "mg", type: "mech.force", params: { on: "box", dir: "down", label: "mg", kind: "gravity" } },
    anchors: { tail: "作用点", tip: "箭头尖", dir: "方向" },
    notes: "支持力方向用 <斜面>.normal；摩擦力与相对运动(趋势)方向相反",
  },
  resolve(p, ctx) { /* 计算起点、方向向量、长度 */ },
  anchors(g) { return { tail: g.tail, tip: g.tip, dir: g.dir }; },
  parts(g) { return [shaft(g), head(g), label(g)]; },
};
```

## 3. 注册与提示词生成

```ts
registry.register(mechanicsPack);          // 每个 pack 导出插件数组
registry.promptDoc({ packs: ["core","mechanics"], grade: "senior" });
// → 生成 Markdown：每个图元的 summary、参数表（来自 zod describe）、锚点、示例、注意事项
registry.schemaFor("mech.force");           // 校验用
```
Planner 先判断题型域，Lecturer 只注入相关 pack 的文档，控制提示词长度。

## 4. 各题型域图元清单

### core（原语，所有题型共用）
point, line, arrow, arc, angleMark（角度弧 + 标签）, polyline, path, circle, ellipse, rect, polygon, text, latex, axes（坐标轴）, grid, dimension（尺寸线）, hatch（阴影线）, dashedGuide（辅助虚线）, brace（大括号）

### mechanics（M1）
| 图元 | 说明 |
|---|---|
| ground / wall / ceiling | 带阴影线的地面、墙、天花板 |
| incline | 斜面（倾角、长度、朝向、是否光滑标注） |
| block / ball / cart | 物块、小球、小车（可放在 ground/incline 上） |
| rope | 绳（两端连接对象或锚点，可绕滑轮） |
| pulley | 定滑轮 / 动滑轮 |
| spring | 弹簧（自然长度、伸长量、两端连接） |
| rod / lever / pivot | 轻杆、杠杆、支点（初中杠杆题） |
| force | 力的示意图 |
| forceDecompose | 力的正交分解（沿给定轴系） |
| forceCompose | 力的合成（平行四边形 / 三角形） |
| fbd | 隔离体：把物体单独提出来画受力 |
| motionArrow | 运动方向 / 运动趋势标注 |
| container / liquid | 容器与液体（初中浮力、压强） |

### kinematics（M3）
trajectory（抛物线 / 直线 / 圆）, velocityVector, accelerationVector, strobe（频闪点）, graph（v-t / x-t / a-t，支持面积阴影、斜率切线、交点标注）, circularMotion, orbit（行星轨道）, planet, distanceMarker

### electricity（M4）
battery, resistor, rheostat, bulb, switch, ammeter, voltmeter, capacitor, fuse, wire, junction, circuit（给连接关系自动网格布局与布线，初中/高中电路题主力）

### electromagnetism（M4）
charge, fieldLines（点电荷 / 匀强 / 等量同异号）, equipotential, uniformField（× / · 阵列、匀强电场线）, particlePath（带电粒子轨迹，按 qvB 解析计算圆心半径）, rails + slidingRod（电磁感应导轨）, coil, magnet, compass

### optics（M4）
planeMirror, lens（凸 / 凹）, prism, glassBlock, normal, ray（按反射定律 / 折射定律自动计算，支持全反射）, imageConstruction（成像作图：三条特殊光线）, eye, object（物体箭头）

### thermal-waves（M5）
cylinder + piston, gasState（p-V 图）, thermometer, waveform（横波图、可平移）, springOscillator, pendulum

## 5. 新增图元流程
1. 在对应 pack 新建文件，实现 `FigurePlugin`。
2. 在 `/dev/figures` 调参预览，确认几何与绘制顺序。
3. 补几何单测（关键约束，如“光线满足折射定律”）。
4. 在 `examples/lessons/` 加一个使用它的示例，作为少样本示例和回归用例。
