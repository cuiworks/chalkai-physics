# ChalkAI Physics 第三方声明

ChalkAI Physics 使用下列组件。项目的 Apache 2.0 许可仅覆盖项目有权授权的部分。第三方组件适用各自的许可、版权声明及使用条件。

| 组件 | 许可与说明 |
| --- | --- |
| [GSAP](https://gsap.com/standard-license/) 和 CSSPlugin | GreenSock 的 Standard “No Charge” License，另有关于竞争产品的限制。请保留原始声明和标识。开发可视化动画创作工具时请先核对该许可。 |
| [Next.js](https://github.com/vercel/next.js)、[React](https://github.com/facebook/react)、[Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | MIT |
| [Lucide](https://lucide.dev/license) | ISC，含 Feather 的 MIT 许可部分 |
| [Fastify](https://github.com/fastify/fastify)、[Zod](https://github.com/colinhacks/zod) | MIT |
| [MathJax](https://github.com/mathjax/MathJax)、[Playwright](https://github.com/microsoft/playwright) | Apache License 2.0 |
| [霞鹜文楷](https://github.com/lxgw/LxgwWenKai)、[思源系列 Noto CJK](https://github.com/notofonts/noto-cjk) | 字体按 [SIL Open Font License 1.1](https://openfontlicense.org/open-font-license-official-text/) 提供。霞鹜文楷的 [webfont 包](https://github.com/chawyehsu/lxgw-wenkai-webfont) 另附 MIT 许可。 |
| [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) | MIT 及其所含各组件的声明。本机版随附 runtime/LICENSE，容器使用 Node.js 基础镜像。 |

## 核对发行包

本机版和容器构建时，会从已安装的生产依赖和部分构建产物收集版本、许可与声明，写入发行目录的 THIRD_PARTY_LICENSES.txt。该文件可能包含构建时涉及但未随成品分发的模块。程序保留字体和 Playwright 随附的许可文件。升级依赖或重新分发时，请对照锁文件和实际分发内容复核，保留适用的声明。

浏览器、FFmpeg、本地模型和可选云服务由使用者另行选择，其条款由各自提供方规定。请同时核对 [教学内容许可](CONTENT_LICENSE.md)。
