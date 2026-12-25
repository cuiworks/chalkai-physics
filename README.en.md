# ChalkAI Physics

[简体中文](README.md) · **English**

**An AI physics tutor that draws as it teaches.**

[Quick start](#quick-start) · [Your first lesson](#your-first-lesson) · [Data and privacy](#data-and-privacy) · [Troubleshooting](#troubleshooting) · [Development and packaging](#development-and-packaging) · [Community](#community) · [Support](#support) · [License](#license)

Type a middle or high school physics problem, paste a screenshot, or pick a topic. ChalkAI Physics draws force diagrams, ray paths, and circuits as it explains the reasoning and works through the equations. Pause to ask about an object on the board, replay a step, or export the lesson as a PDF.

**Try 12 built-in lessons without an account, an API key, or a separate database installation.** The app runs on your computer. There is no hosted version.

The interface and sample lessons are in Simplified Chinese. This guide pairs English instructions with the labels you’ll see on screen.

![A chalkboard lesson on a block at rest on an incline. Colored arrows show the forces on the left. Equations for the normal force and friction appear on the right, with captions and playback controls below.](assets/chalkai-physics-incline.png)

## Quick start

### Watch lessons with one file

If you have `ChalkAI-Physics.html`, double-click it. The first of 12 lessons starts in your browser. Use the selector at the top left to switch lessons. The board and captions work offline. Narration starts muted. Select the speaker to enable browser speech, which can use network voices.

To ask questions, generate lessons, review steps or export a PDF, use the local app below. Source checkouts omit the generated HTML file. See [Development and packaging](#development-and-packaging) to build it.

### From a prebuilt package

If you have a package for your operating system and CPU, extract the entire archive into a writable folder. It includes Node.js.

| Platform | How to start |
| --- | --- |
| Windows | Double-click `start.cmd`. |
| macOS | Double-click `start.command`. |
| Linux | Run `./start.command` from the extracted folder. |

The same scripts also work in a source checkout with Node.js installed.

Keep the launcher window open. If the browser doesn't open, copy the address shown there. Press **Ctrl+C** to stop.

### From source with Node.js

We recommend Node.js 24. Node.js 22.x is also supported from 22.13 onward. Run the following command from the repository root.

```sh
npm start
```

The first launch needs internet access to install dependencies and build the web app. The launcher opens your browser at [http://127.0.0.1:3000](http://127.0.0.1:3000) by default. If the port is busy, it tries the next one. Use the address printed in the terminal. Keep the terminal open and press **Ctrl+C** to stop the app.

### With Docker Compose

Run the following command from the repository root. The first build requires internet access.

```sh
docker compose up -d --build
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). If port 3000 is busy, set `WEB_PORT` in the root `.env` file before starting Compose. Run `docker compose down` to stop the app and keep the data volume.

## Your first lesson

On the home page, select **播放示范课** (Play sample lesson) to see how the forces on a block balance on an incline. Drag the timeline to review the diagram and equations at any point. Select **黑板粉笔** (Blackboard) to match the screenshot above.

When a lesson has no recorded narration, the browser can read it aloud. Voice quality and timing depend on your browser and installed voices. The board and captions work without audio.

### Solve your own problem

For a first test, copy the question below. It asks for the acceleration of a 2 kg object under a net force of 6 N.

> 一个质量为 2 kg 的物体受到 6 N 的合力，它的加速度是多少？

1. Under **讲我的题** (Solve my problem), type a question or paste an image. For a topic overview, choose **讲知识点** (Explain a concept). Expand the grade and level controls only if you want to change them.
2. Select **连接 AI 并讲解** (Connect AI and start). Choose a provider under **模型服务**. Closing settings preserves your question. **测试连接** (Test connection) is optional. It sends a short request to the main model and may incur charges. It does not save settings or test vision, speech, or other models.
3. Select **保存并开始讲解** (Save and start). Next time, select **开始讲解** (Start lesson). If generation fails before the first step, **检查设置并重试** lets you correct the settings and retry the same question.

| Provider | What to enter |
| --- | --- |
| Local Ollama | Start Ollama, choose **Ollama · 本机**, and choose a downloaded model. A single available model is selected automatically. You can also enter a name manually. In Docker, the preset uses `host.docker.internal`. Ollama on the host must accept connections from the container. |
| Cloud service | Choose a preset and paste your API key. **如何获取密钥** opens the provider’s instructions. Model names and availability vary by account and region. See [Volcengine Ark](https://docs.volcengine.com/docs/ark/model-list?lang=zh), [Alibaba Cloud Model Studio](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai), or [DeepSeek](https://api-docs.deepseek.com/). |
| Custom endpoint | Choose **自定义兼容接口** and enter the base URL under **接口地址**. The service must support OpenAI-compatible Chat Completions, JSON output, and streaming. |

Image questions require a vision-capable model. Under **高级设置** (Advanced settings), you can change the preset model name, configure narration, select separate models for solving problems, interpreting images, and answering follow-up questions, and adjust reasoning effort.

Under **语音讲解** (Narration), choose browser speech, Doubao speech, or **仅显示字幕** (Captions only). Doubao speech requires a separate speech service key.

## Data and privacy

- **Storage and upgrades.** Lessons, images, audio, and settings live in `data/` by default. Before upgrading a prebuilt package, stop the app, back up this folder, and copy it into the new installation. Docker uses a named volume. Keep the same Compose project name across upgrades to reuse it.
- **Existing lessons.** A fresh installation creates `data/chalkai-physics.db`. If several databases exist, the app checks `chalkai-physics.db`, `chalkaloud.db`, then `physics_teacher.db`, using the first one it finds. Set `DATABASE_URL` to choose a specific database.
- **API keys.** The app stores keys saved through the interface in **plain text** in `data/settings.json`. On systems with POSIX permissions, only the file owner can read and write it. The settings API omits secret values. Never share a used installation folder. **恢复默认** (Restore defaults) clears saved settings while keeping lessons and environment variables.
- **Environment variables.** You can configure models and speech through environment variables or a root `.env` file. See [.env.example](.env.example) and [.env.advanced.example](.env.advanced.example). Settings saved in the app take precedence. Restart after changing environment variables. The Docker image excludes the project’s `.env` file and uses in-app configuration by default.
- **Network access.** Cloud models receive your question, images, and relevant context. Cloud speech services receive the narration script. Browser speech may also use an online voice. For offline use after setup, choose a downloaded local model and captions only. Check generated explanations and calculations before relying on them.
- **Local access.** The app is designed for one user on one computer. The supplied Compose configuration binds the published port to the host’s loopback interface. Keep the service off the public internet.

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| The browser didn’t open | Copy the address from the terminal. For a headless launch from source, use `npm start -- --no-open`. |
| Setup stopped or the UI looks stale | Run `npm run doctor` from the repository root to check the runtime and samples. Retry `npm start` after an interrupted download. After switching branches or changing frontend settings, use `npm run build:local` to rebuild. |
| PDF export fails | Install Chrome or Chromium on the machine running the app. Set `CHROMIUM_EXECUTABLE_PATH` to the executable if needed. The slim Docker image omits the browser. |
| You need video export | Install FFmpeg and Chrome or Chromium. Run `pnpm video --help` from the repository root for options. |

## Development and packaging

Use pnpm 10.13.1, the version pinned in [package.json](package.json). To install dependencies and start the development servers, run the following commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm dev:all
```

Development uses port 3000 for the web app and 8787 for the API. The local launcher serves both on one port. Run the checks in a separate terminal or stop the development servers with **Ctrl+C** first.

```sh
pnpm typecheck
npm test
npm run test:browser
```

The browser test uses a temporary data directory and a mock model. Install the Chromium build that matches Playwright or set `CHROMIUM_EXECUTABLE_PATH` to a compatible browser.

Run `npm run package:demo` to generate `dist/ChalkAI-Physics.html`. You can share this file by itself. It uses system fonts, includes the player, examples and notices, and excludes user settings and lesson history. Run `npm run test:demo` to rebuild and check all 12 lessons with the browser offline.

To build a local package, run `npm run package:local` in a clean checkout on the target operating system and CPU architecture. The result appears under `dist/chalkai-physics-*`. The packager copies the Node.js license. If it cannot find the file, set `NODE_LICENSE_PATH` to the license for your installed Node.js version and try again.

Test the package from the repository root before compressing the entire output folder. For example, on an Apple silicon Mac, run the following command.

```sh
npm run test:browser -- dist/chalkai-physics-darwin-arm64
```

Check redistribution rights for dependencies, lessons, and narration before sharing a build. Packaging does not upload anything.

## Community

Teachers, students, and developers are welcome. Which step made a problem click for you? Where could the explanation be clearer?

- **Share feedback.** Use [GitHub Issues](https://github.com/cuiworks/chalkai-physics/issues) to share a classroom experience, suggest a feature, or report a bug. For a physics error, include the lesson title, timestamp, and the reasoning behind your correction.
- **Contribute.** To add an original lesson, improve a diagram, or fix a bug, read the [contribution guide](CONTRIBUTING.md) (in Chinese) and open a [pull request](https://github.com/cuiworks/chalkai-physics/pulls).

Remove student names, IDs, and API keys before posting. For a security issue, ask for a private contact channel first and keep vulnerability details out of public posts.

## Support

If ChalkAI Physics helped you understand a problem or gave you an idea for a class, you can buy the author a coffee. Contributions are optional and help cover model and speech testing, new lessons, and maintenance.

You can also star the project, share it with a teacher or classmate, or tell us which step in a lesson could be clearer.

<details>
<summary>Show the WeChat tip code</summary>

<a href="assets/weichat.jpg"><img src="assets/weichat.jpg" alt="WeChat tip code for the author of ChalkAI Physics" width="360"></a>

Scan with WeChat or click the image to view it at full size. You can also open the [support page](SPONSOR.md).

</details>

## License

The project’s code, documentation, and original examples are available under the [Apache License 2.0](LICENSE). The license permits modification, commercial use, and redistribution under its terms. When redistributing, include the license, retain applicable copyright and [NOTICE](NOTICE) statements, and identify modified files.

- [Teaching content](CONTENT_LICENSE.md) explains which examples are covered and how user inputs, third-party materials, and generated outputs are treated.
- [Brand guidelines](TRADEMARKS.md) cover the ChalkAI Physics name and logo. You may describe a derivative as “based on ChalkAI Physics.”
- [Third-party notices](THIRD_PARTY_NOTICES.md) cover software and fonts distributed under their own terms, including GSAP. Local packages and Docker images include `THIRD_PARTY_LICENSES.txt`. Select **开源许可** (Licenses) in the home page footer to read the project license offline.
