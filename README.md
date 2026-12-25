# ChalkAloud · 会说话的粉笔

**边画边讲的 AI 物理白板** · [本地启动](#本地启动) · [开发与打包](#开发与打包) · [参与贡献](CONTRIBUTING.md) · [Apache 2.0](LICENSE)

ChalkAloud is a local-first physics tutor that draws diagrams and explains each step aloud.

输入一道初高中物理题、粘贴截图或指定知识点。ChalkAloud 一边讲解，一边画出受力图、光路和电路，逐步写下公式。没听懂时可以暂停，点选图中的对象追问。课后可以回放、审阅步骤或导出 PDF。

**第一次使用可以直接看 12 节示范微课。** 无需注册、配置模型或安装数据库。应用只在本机运行，没有托管站点。

![ChalkAloud 斜面受力示范课，左侧分解重力，右侧同步推导支持力和摩擦力，下方显示讲解字幕与进度](docs/images/chalkaloud-incline.png)

## 本地启动

选一种适合你的方式即可。

| 手头有什么 | 如何启动 |
| --- | --- |
| 已打包的本机版 | 完整解压到可写目录。Windows 双击 `start.cmd`，macOS 双击 `start.command`，Linux 运行 `./start.command`。发行包已包含 Node.js。 |
| 源码和 Node.js | 推荐 Node.js 24，也可用 22.13 以上的 22.x。在仓库根目录运行 `npm start`，也可以用上述启动脚本。首次需要联网下载依赖并构建页面。 |
| 源码和 Docker Compose | 在仓库根目录运行 `docker compose up -d --build`，首次构建需要联网。打开 [ChalkAloud](http://127.0.0.1:3000)。 |

本机版和源码版会自动打开浏览器。默认地址为 [http://127.0.0.1:3000](http://127.0.0.1:3000)。如果端口被占用，启动器会尝试下一个端口，以窗口中显示的地址为准。保持窗口打开，按 **Ctrl+C** 停止服务。Docker 版用 `docker compose down` 停止，数据卷会保留。

## 上第一节课

1. 打开「示范微课」，试试斜面受力分析。拖动时间轴，查看任一步的图和公式。没有配音时会尝试用浏览器朗读，声音和同步精度取决于系统语音包及浏览器。无语音时仍可看板书和字幕。
2. 想讲自己的题，直接输入文字或粘贴图片，点击「开始板书推演」。未配置模型时会出现设置窗口，关闭后保留题目。
3. 选择模型服务，填写自己的 API Key。也可以选择本机 Ollama，先启动 Ollama 并填写已安装的模型名。自定义服务须兼容 OpenAI Chat Completions，支持 JSON 和流式输出。图片题还要求模型支持视觉输入。
4. 点击「测试连接」会向主模型发送一条简短请求，云服务可能计费。测试不会保存设置，也不验证视觉、分角色模型或语音。保存后新任务立即使用新设置。

可在「高级设置」中单独指定解题、视觉、追问模型与思考强度。预设名称可修改，请以账号开通的模型和地域为准。参考 [火山方舟](https://docs.volcengine.com/docs/ark/model-list?lang=zh)、[千问百炼](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai) 和 [DeepSeek](https://api-docs.deepseek.com/) 的接口说明。豆包语音为独立选项，需要相应语音服务的密钥。

## 数据和隐私

- 课程、图片、音频和设置默认保存在 `data/`，Docker 使用命名卷。更新本机版前请停止服务、备份这个目录，再将其复制到新版本中。请勿把运行过的目录直接发给别人。
- 新安装使用 `data/chalkaloud.db`。如果目录中只有旧版 `physics_teacher.db`，程序会直接沿用它，两个文件同时存在时优先使用新库。可用 `DATABASE_URL` 明确指定。Docker 升级时保持原 Compose 项目名，以便继续使用相同的数据卷。
- 网页保存的密钥以明文写入本机 `data/settings.json`，在支持 POSIX 权限的系统上仅文件所有者可读写。设置接口不回传密钥。点击「恢复默认」会清除网页保存的配置，保留课程和环境变量。
- 模型和语音可通过环境变量或根目录 `.env` 设置，见 [.env.example](.env.example) 和 [.env.advanced.example](.env.advanced.example)。网页设置优先。更改环境变量后重启。Docker 版默认使用网页设置，不会把项目的 `.env` 打进镜像。
- 选择云端模型会把题目、图片和相关上下文发送给服务商，云端语音会发送讲稿。浏览器朗读也可能使用系统提供的网络语音。需要离线时请使用已下载的本地模型并关闭联网语音。模型生成的结果请自行核对。
- 这是单机版，默认仅供本机使用。Docker 只将端口映射到本机回环地址。请勿把服务直接公开到公网。Docker 中的 Ollama 预设通过 `host.docker.internal` 连接宿主机，需保证宿主机的模型服务允许容器访问。

## 常见问题

- 浏览器没有自动打开时，复制启动窗口中的地址。无图形环境可运行 `npm start -- --no-open`。
- 运行 `npm run doctor` 检查运行环境和示范课。依赖下载中断后可以重新启动。切换分支或修改前端环境配置后可执行 `npm run build:local` 强制重建。
- 导出 PDF 需要本机可用的 Chrome 或 Chromium，必要时通过 `CHROMIUM_EXECUTABLE_PATH` 指定可执行文件。精简 Docker 镜像未包含浏览器。视频导出另需 FFmpeg，详见下方文档。

## 开发与打包

```sh
pnpm install --frozen-lockfile
pnpm dev:all
pnpm typecheck
npm test
npm run test:browser
npm run package:local
```

开发模式分别使用 3000 和 8787 端口。本机版共用一个端口。浏览器测试会创建隔离的数据目录和模拟模型，需安装 Playwright 对应的 Chromium，或指定 `CHROMIUM_EXECUTABLE_PATH`。

打包命令生成当前操作系统和 CPU 架构的 `dist/ChalkAloud-*` 目录。请在目标平台上构建，在源码根目录执行 `npm run test:browser -- dist/对应目录名` 验证新包，然后压缩整个发行目录。请使用干净的源码副本，发布前核对许可证、课程和配音的分发权限。仓库不自动上传任何发行包。

本机版会复制当前 Node.js 的许可。若安装方式未提供该文件，请将 `NODE_LICENSE_PATH` 指向与当前版本匹配的 Node.js LICENSE 后再打包。

## 开源许可

- **代码、文档和原创示例**采用 [Apache License 2.0](LICENSE)，可依协议修改、商用和再分发。分发时请附许可，保留适用的版权与 [NOTICE](NOTICE) 声明，并在改过的文件中标明修改。
- **教学内容**的范围见 [教学内容许可](CONTENT_LICENSE.md)。用户导入的题目、第三方素材和生成结果有各自的权利边界。
- **ChalkAloud 名称与标识**见 [品牌使用说明](TRADEMARKS.md)。介绍派生项目时可以注明“基于 ChalkAloud 开发”。
- **第三方软件和字体**适用各自的许可，包括 GSAP 的独立许可。详见 [第三方声明](THIRD_PARTY_NOTICES.md)。本机版和 Docker 镜像包含 `THIRD_PARTY_LICENSES.txt`，首页底部的「开源许可」可离线阅读项目许可。

## 设计文档

下列文档记录原始设计，实际启动方式和可用功能以上文为准。

| 文档 | 内容 |
|---|---|
| [docs/01-overview.md](docs/01-overview.md) | 产品目标、用户、已确认决策、调研结论 |
| [docs/02-architecture.md](docs/02-architecture.md) | 总体架构、目录结构、技术栈、数据流 |
| [docs/03-lesson-dsl.md](docs/03-lesson-dsl.md) | 讲解脚本格式（Lesson / Step / Action） |
| [docs/04-board-engine.md](docs/04-board-engine.md) | 白板引擎：布局、渲染、笔画动画、时间轴、主题 |
| [docs/05-figure-plugins.md](docs/05-figure-plugins.md) | 图元插件规范与各题型域图元清单 |
| [docs/06-orchestrator.md](docs/06-orchestrator.md) | AI 编排：识题、解题、校验、讲稿、插讲问答 |
| [docs/07-volcengine.md](docs/07-volcengine.md) | 模型与语音接入：OpenAI 兼容 LLM SDK + 豆包语音合成/识别 |
| [docs/08-session-interrupt.md](docs/08-session-interrupt.md) | 会话状态机、WebSocket 协议、打断机制 |
| [docs/09-frontend.md](docs/09-frontend.md) | 前端页面：学生播放器、老师审阅、调试页 |
| [docs/10-roadmap-testing.md](docs/10-roadmap-testing.md) | 里程碑、测试与评估方案 |
| [docs/11-video-export.md](docs/11-video-export.md) | 竖屏/横屏视频导出与批量内容生产管线 |
