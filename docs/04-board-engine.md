# 04 白板引擎（board-engine）

纯 TypeScript 库，不依赖 React。输入讲解脚本 + 各步骤时间信息，输出可播放、可暂停、可拖动的白板动画。

## 1. 模块划分

```mermaid
flowchart LR
    Lesson --> Registry["registry<br/>图元插件注册表"]
    Registry --> Solver["scene<br/>场景求解"]
    Solver --> Layout["layout<br/>分区排版 / 标签防重叠"]
    Layout --> Render["render<br/>SVG + rough.js + MathJax"]
    Timing["cue 时间<br/>(来自语音合成)"] --> Timeline["timeline<br/>GSAP 时间轴"]
    Render --> Timeline
    Theme["themes"] --> Render
    Timeline --> Player["Player API"]
```

## 2. 坐标系
- **屏幕**：白板固定 16:9 逻辑画布（1600×900），SVG viewBox 自适应缩放。
- **分区**：`BoardLayout.regions` 用 0~1 归一化坐标。
- **图区世界坐标**：单位“米”，y 轴向上；引擎根据所有对象包围盒自动推断缩放与留白。

## 3. 场景求解（scene）
1. 收集 `create` 动作，按依赖（`on`、`force` 等引用）拓扑排序。
2. 依次调用插件 `resolve(params, ctx)` 求几何；`ctx` 提供已求解对象的锚点查询。
3. `update` / `animate` 只改参数，重新求解受影响的子图（物块下滑时，其上的力箭头跟着移动）。
4. 求解失败返回结构化错误，供校验器回传 LLM。

## 4. 布局（layout）
- **图区**：包围盒自动缩放；对象过小时整体放大；`camera` 动作可临时聚焦。
- **推导区**：公式逐行排版；行高按公式实际高度；超出区域时自动插入 `clearRegion`（“擦掉重写”）或滚动（可配置）。
- **标签防重叠**：每个标签有 8 个候选位置，按与线条、其它标签、箭头的距离打分取最优。
- **力箭头长度**：给定 `magnitude` 时按比例，否则按类型给默认长度，限制在 [0.6, 2.0] 倍物体尺寸内。
- **同点多力**：作用点相同、方向相近的力自动错开标签。

## 5. 渲染（render）
- SVG 场景图：每个对象一个 `<g data-id>`，每个部件（part）一个子 `<g>`，便于部分绘制和点击命中。
- 线型几何 → **rough.js** `generator.path()` 生成手绘路径（固定随机种子 `seed = hash(id)`，保证重放一致）。
- 公式：**MathJax v3 `tex2svg`**，按 `latex + 字号` 缓存。
- 中文 / 文字：SVG `<text>`，字体由主题提供（马克笔风手写体）。
- 交互：对象可点击（用于“点选提问”），hover 高亮。

## 6. 笔画动画
| 元素 | 实现 |
|---|---|
| 线、箭头、弧、轨迹、轮廓 | 计算 `getTotalLength()`，`stroke-dasharray/dashoffset` 从全长到 0 |
| 箭头 | 先画杆，再画箭头两翼 |
| 填充（物块阴影、地面阴影线） | 轮廓画完后淡入 / 逐条画阴影线 |
| 公式 | 从左到右 clip-path 擦出（MathJax 字形是填充轮廓） |
| 文字 | 逐字遮罩擦出 |
| 圈注、下划线、高亮 | rough 椭圆 / 波浪线描画；荧光笔半透明矩形从左到右展开 |
| 画笔光标（可选） | 一个马克笔图标沿当前绘制路径的笔尖移动 |

部件绘制顺序由插件 `parts()` 定义（如斜面：斜边 → 底边 → 竖边 → 地面阴影线 → 角度弧 → θ 标签）。

## 7. 时间轴（timeline）
- 每个 step 编译为一个 GSAP 子时间轴，起点 = 该 step 音频在总时间线中的偏移。
- 动作开始时间 = `cueTimes[cue]`（无 cue 时为 step 起点）。
- 时长自适应：`min(到下一个 cue 的间隔 × 0.9, 默认时长)`，默认：线 0.6s、箭头 0.5s、公式 按字符数 0.08s/字符（0.6~2.5s）。
- **时钟源**：`AudioContext.currentTime`；每帧 `timeline.seek(audioTime)`，避免漂移。
- 支持 `play / pause / seek(t) / seekToStep(id) / setRate(r)`；seek 时状态可重建（所有动作可逆或可直接跳到终态）。
- 流式追加：新 step 到达时 `appendStep()` 接在末尾。
- 插讲：`qa` 图层的时间轴独立播放，结束后恢复主时间轴。

## 8. 主题（themes）

```ts
interface Theme {
  name: "whiteboard" | "blackboard" | "textbook";
  background: string;              // 背景色 / 纹理
  ink: string;                     // 默认笔色
  palette: {                       // 语义颜色
    gravity: string; normal: string; friction: string; tension: string;
    elastic: string; electric: string; magnetic: string;
    velocity: string; acceleration: string; highlight: string; aux: string;
  };
  strokeWidth: number;
  rough: { roughness: number; bowing: number } | null;   // null = 不做手绘效果
  fonts: { text: string; latexScale: number };
}
```
- **whiteboard（默认）**：白底、深蓝/黑主笔、红蓝绿彩色马克笔、轻微手绘抖动、手写体中文。
- blackboard：深绿/深灰底、粉笔白与彩色粉笔、粗糙度更高。
- textbook：白底、无抖动、细线，印刷体，用于老师审阅或打印。

## 9. 对外 API

```ts
const board = createBoard(container, { theme: "whiteboard" });
board.load(lesson);                       // 预求解、预渲染
board.appendStep(step, timing);           // timing = { offset, duration, cueTimes }
board.attachClock(() => audioCtx.currentTime - startAt);
board.play(); board.pause(); board.seek(12.3); board.seekToStep("s3");
board.on("objectClick", ({ id, stepId }) => ...);
board.snapshot(): SVGElement              // 截图给老师审阅或视觉模型审查
```
