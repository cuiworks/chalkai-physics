# ChalkAI Physics

**简体中文** · [English](README.en.md)

**AI 物理板书老师** · [本地启动](#本地启动) · [开发与打包](#开发与打包) · [欢迎交流](#欢迎交流) · [参与贡献](CONTRIBUTING.md) · [支持项目](#支持项目) · [Apache 2.0](LICENSE)

**边画边讲，让物理看得懂、听得明。**

An AI physics tutor that draws as it teaches.

在自己的电脑上输入一道初高中物理题、粘贴截图或指定知识点。ChalkAI Physics 一边讲解，一边画出受力图、光路和电路，逐步写下公式。没听懂时可以暂停，点选图中的对象追问。课后可以回放、审阅步骤或导出 PDF。

**只想看课？** 拿到单文件示范版后，双击 `ChalkAI-Physics.html`，浏览器会直接播放第一课。12 节课的板书和字幕都能离线观看，无需安装、注册或填写密钥。

**想讲自己的题？** 打开[本机版](#本地启动)，输入题目或粘贴一张截图即可开始设置。应用在自己的电脑上运行，没有托管站点。

![ChalkAI Physics 斜面受力示范课，黑板左侧用彩色粉笔分解重力，右侧同步推导支持力和摩擦力，下方显示讲解字幕与进度](assets/chalkai-physics-incline.png)

## 本地启动

如果拿到的是本机版压缩包，只需三步。

1. **完整解压**到自己的文件夹。本机版自带运行环境，无需另装 Node.js 或数据库。
2. **启动应用**。Windows 双击 `start.cmd`，macOS 双击 `start.command`，Linux 在解压目录运行 `./start.command`。
3. **点「播放示范课」**。浏览器会自动打开。保留启动窗口，结束时按 **Ctrl+C**。

浏览器没有打开时，复制启动窗口里的地址。默认是 [http://127.0.0.1:3000](http://127.0.0.1:3000)，端口被占用时会自动换一个。

<details>
<summary>下载的是源码，或想用 Docker 启动？</summary>

源码包不含已生成的单文件示范版和运行环境。请选择以下一种方式。

- **Node.js** · 推荐 [Node.js 24](https://nodejs.org/)，也支持 22.13 以上的 22.x。在仓库根目录运行 `npm start`，或使用上面的启动脚本。首次需要联网下载依赖并构建页面。要生成可分享的单文件版，请看[开发与打包](#开发与打包)。
- **Docker Compose** · 在仓库根目录运行 `docker compose up -d --build`，首次构建需要联网。打开 [ChalkAI Physics](http://127.0.0.1:3000)。用 `docker compose down` 停止，数据卷会保留。

</details>

## 上第一节课

**先看一节。** 首页点黑板就能看斜面受力，点「示范课」可选其他主题。拖动进度条重看没跟上的步骤。单文件版从左上角换课，点喇叭开启朗读。朗读效果取决于系统语音和浏览器。

**讲自己的题。** 在本机版试试这道题。

> 一个质量为 2 kg 的物体受到 6 N 的合力，它的加速度是多少？

1. 输入题目或粘贴截图，点「连接 AI 并讲解」。想听概念可先选「讲知识点」。学段和讲解难度可以保留默认值。
2. 选用云端服务时，粘贴自己的密钥。没有密钥可点「如何获取密钥」。用本机模型时，先启动 Ollama，再选「Ollama · 本机」，从列表中选模型。只有一个时会自动选中，也可手动填写。
3. 点「保存并开始讲解」。关掉设置窗口会保留题目。下次直接点「开始讲解」。讲解未能开始时，可以点「检查设置并重试」。

<details>
<summary>如何测试连接、换模型或修改语音？</summary>

「测试连接」会向主模型发送一条简短请求，云服务可能计费。测试不会保存设置，也不验证视觉、分角色模型或语音。图片题需要支持视觉输入的模型。自定义服务须兼容 OpenAI Chat Completions，支持 JSON 和流式输出。

在「高级设置」中可修改预设模型名、百炼专属地址、语音讲解、解题、视觉、追问模型与思考强度。请以账号开通的模型和地域为准。参考 [火山方舟](https://docs.volcengine.com/docs/ark/model-list?lang=zh)、[千问百炼](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai) 和 [DeepSeek](https://api-docs.deepseek.com/) 的接口说明。豆包语音需要独立的语音服务密钥。

</details>

## 数据和隐私

- 课程、图片、音频和设置默认保存在 `data/`，Docker 使用命名卷。更新本机版前请停止服务、备份这个目录，再将其复制到新版本中。请勿把运行过的目录直接发给别人。
- 新安装使用 `data/chalkai-physics.db`。升级时会直接沿用已有数据库，无需改名。多个库并存时，按 `chalkai-physics.db`、`chalkaloud.db`、`physics_teacher.db` 的顺序选择，也可用 `DATABASE_URL` 明确指定。Docker 升级时保持原 Compose 项目名，以便继续使用相同的数据卷。
- 网页保存的密钥以明文写入本机 `data/settings.json`，在支持 POSIX 权限的系统上仅文件所有者可读写。设置接口不回传密钥。点击「恢复默认」会清除网页保存的配置，保留课程和环境变量。
- 模型和语音可通过环境变量或根目录 `.env` 设置，见 [.env.example](.env.example) 和 [.env.advanced.example](.env.advanced.example)。网页设置优先。更改环境变量后重启。Docker 版默认使用网页设置，不会把项目的 `.env` 打进镜像。
- 选择云端模型会把题目、图片和相关上下文发送给服务商，云端语音会发送讲稿。浏览器朗读也可能使用系统提供的网络语音。需要离线时请使用已下载的本地模型并关闭联网语音。模型生成的结果请自行核对。
- 这是单机版，默认仅供本机使用。Docker 只将端口映射到本机回环地址。请勿把服务直接公开到公网。Docker 中的 Ollama 预设通过 `host.docker.internal` 连接宿主机，需保证宿主机的模型服务允许容器访问。

## 常见问题

- 浏览器没有自动打开时，复制启动窗口中的地址。无图形环境可运行 `npm start -- --no-open`。
- 运行 `npm run doctor` 检查运行环境和示范课。依赖下载中断后可以重新启动。切换分支或修改前端环境配置后可执行 `npm run build:local` 强制重建。
- 导出 PDF 需要本机可用的 Chrome 或 Chromium，必要时通过 `CHROMIUM_EXECUTABLE_PATH` 指定可执行文件。精简 Docker 镜像未包含浏览器。视频导出另需 FFmpeg，可在源码根目录运行 `pnpm video --help` 查看用法。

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

**单文件示范版** · 装好依赖后运行 `npm run package:demo`，生成 `dist/ChalkAI-Physics.html`。只需把这个文件发给学生。文件内含 12 节示范课、播放器及许可声明，使用系统字体，不包含个人课程和设置。用 `npm run test:demo` 重新打包并在浏览器断网模式下检查。AI 讲题、追问、审阅和导出请用本机版。

**本机版** · `npm run package:local` 生成当前操作系统和 CPU 架构的 `dist/chalkai-physics-*` 目录。请在目标平台上构建，在源码根目录执行 `npm run test:browser -- dist/对应目录名` 验证新包，然后压缩整个发行目录。请使用干净的源码副本，发布前核对许可证、课程和配音的分发权限。仓库不自动上传任何发行包。

本机版会复制当前 Node.js 的许可。若安装方式未提供该文件，请将 `NODE_LICENSE_PATH` 指向与当前版本匹配的 Node.js LICENSE 后再打包。

## 欢迎交流

欢迎老师、同学和开发者分享使用体验。哪一步板书帮你看懂了题目？哪处讲解还可以更清楚？

- **交流与反馈** · 在 [GitHub Issues](https://github.com/cuiworks/chalkai-physics/issues) 分享课堂用法、提出功能建议或反馈问题。遇到物理错误时，请附上课名、播放时间和你认为正确的推导，方便大家复现和讨论。
- **参与贡献** · 想补充原创示范课、改进板书或修复问题，可以先读 [贡献指南](CONTRIBUTING.md)，再提交 [Pull Request](https://github.com/cuiworks/chalkai-physics/pulls)。

公开发帖前，请遮住学生姓名、学号和密钥等信息。若发现安全问题，请先询问私下联系方式，避免在公开帖子中披露漏洞细节。

## 支持项目

如果 ChalkAI Physics 帮你看懂了一道物理题，或给你的课堂带来了新灵感，欢迎请作者喝杯咖啡。赞赏完全自愿，用于模型和语音测试、示范课制作与日常维护。

给项目点一颗 Star、分享给老师和同学，或指出一道题里讲得不够清楚的地方，也都是对项目的支持。

<details>
<summary>用微信赞赏 · 点击展开</summary>

<a href="assets/weichat.jpg"><img src="assets/weichat.jpg" alt="ChalkAI Physics 作者的微信赞赏码" width="360"></a>

用微信扫一扫，或点击图片查看原图。也可以打开[独立赞赏页](SPONSOR.md)。

</details>

## 开源许可

- **代码、文档和原创示例**采用 [Apache License 2.0](LICENSE)，可依协议修改、商用和再分发。分发时请附许可，保留适用的版权与 [NOTICE](NOTICE) 声明，并在改过的文件中标明修改。
- **教学内容**的范围见 [教学内容许可](CONTENT_LICENSE.md)。用户导入的题目、第三方素材和生成结果有各自的权利边界。
- **ChalkAI Physics 名称与标识**见 [品牌使用说明](TRADEMARKS.md)。介绍派生项目时可以注明“基于 ChalkAI Physics 开发”。
- **第三方软件和字体**适用各自的许可，包括 GSAP 的独立许可。详见 [第三方声明](THIRD_PARTY_NOTICES.md)。本机版和 Docker 镜像包含 `THIRD_PARTY_LICENSES.txt`，首页底部的「开源许可」可离线阅读项目许可。
