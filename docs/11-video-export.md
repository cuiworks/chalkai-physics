# 11 视频导出与批量生产（短视频 / 内容变现）

`apps/video` 提供离线 MP4 视频导出与批量生产管线：复用 `board-engine`、全部物理图元包、SQLite 缓存和豆包语音，将物理讲解渲染成**竖屏（9:16，适配抖音/视频号/小红书/Shorts）**或**横屏（16:9，适配 B站/YouTube/B端交付）**成片，并同步生成封面图、SRT 字幕和可直接复制的发布文案。

## 1. 环境依赖

- **FFmpeg**（`ffmpeg` 在 PATH 中，需含 `libx264` + `aac`）
- **Chromium / Chrome**：自动优先复用本机 Playwright 缓存（`~/Library/Caches/ms-playwright`）或系统 Chrome，也可通过 `CHROMIUM_EXECUTABLE_PATH` 指定路径

## 2. 常用命令

### 查看本地已有讲解与内置示例
```bash
pnpm video list
```

### 从数据库导出已有讲解（0 额外模型/语音费用）
```bash
# 导出单条（默认 1080x1920 竖屏）
pnpm video export --lesson les_ad02f1d2-3

# 同时导出竖屏 + 横屏，自定义账号名和底部引导语
pnpm video export --lesson les_ad02f1d2-3 --format both --brand "@老王讲物理" --cta "关注我，每天一道高考物理"

# 一次性导出数据库里全部缓存讲解
pnpm video export --all-db --out ./out/all-db --skip-existing
```

### 从内置示例导出（适合离线调样式/测性能）
```bash
# 无语音离线预览（按字数估算节奏）
pnpm video export --sample incline-static --format vertical

# 合成真实豆包语音并导出
pnpm video export --sample incline-static --tts --format vertical
```

### 输入一道新题，一键生成并导出视频
```bash
pnpm video generate --text "质量为2kg的物块静止在倾角30°的粗糙斜面上，求支持力和静摩擦力。" --grade senior --format vertical
```

### 批量从题目清单生产成片（核心商业化流水线）
支持 `.json`（参考 [examples/batch-problems.json](../examples/batch-problems.json)）、`.jsonl` 以及 `.txt` / `.md`（空行分段，支持 `1. ` 编号）：

```bash
# 试跑前 2 题，严格拦截数值复算未通过的题目
pnpm video batch examples/batch-problems.json --limit 2 --strict-verify --skip-existing

# 生产全套竖屏 + 叠加低音量背景音乐
pnpm video batch examples/batch-problems.json --format vertical --bgm ./assets/bgm.mp3 --bgm-volume 0.1
```

## 3. 输出目录结构

```text
out/<batch>/
├── manifest.json          # 机器可读清单（含 Token 消耗、复算状态、所有输出路径）
├── SUMMARY.md             # 人工抽检汇总表（标注每条是否通过数值复算）
└── 001_incline-static/
    ├── 001_incline-static.mp4   # H.264 (yuv420p) + AAC，faststart，全平台兼容
    ├── cover.png                # 自动带大字封面图（底层透出题目板书）
    ├── 001_incline-static.srt   # 词级时间戳切分的标准字幕
    ├── meta.json                # 单条元数据
    └── publish.md               # 标题 / 封面文案 / 正文 / 话题标签（直接复制发布）
```

## 4. 竖屏原生重排说明

竖屏（`1080×1920`）并非把 `16:9` 白板硬缩小加黑边，而是：
- 通过 `setBoardSize(900, 1150)` 将白板本身切换为竖屏比例
- 将 `figure`（物理情景图与受力图）放在上半区，`derivation`（公式推导）放在下半区，自动画水平分隔线并支持长文本自动换行
- 顶部配有账号头部条 + 分阶段进度条，底部配有大字高对比字幕区与关注引导栏，确保手机端公式和文字清晰可读。

## 5. 环境变量（可选）

可在 `.env` 中设置默认品牌信息：
- `VIDEO_BRAND_NAME` 设置顶部账号名，默认显示 ChalkAloud。单次导出可用 `--brand` 覆盖。
- `VIDEO_BRAND_CTA`：默认底部引导语
- `CHROMIUM_EXECUTABLE_PATH`：自定义 Chromium/Chrome 可执行文件路径
