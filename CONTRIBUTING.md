# 参与 ChalkAI Physics

欢迎改进讲解、修正物理错误、补充示范课或解决本地运行问题。启动方式见 [README](README.md#本地启动)。

## 反馈问题

请描述系统和浏览器版本、启动方式、复现步骤、实际结果与预期结果。反馈板书问题时，附上示范课名称和播放时间，或提供不含个人信息的最小例题。请勿上传密钥、完整配置、课程数据库或包含个人信息的截图。

## 贡献示范课

1. 参考 [斜面受力示例](examples/lessons/incline-static.json) 和 [讲解脚本定义](packages/dsl/src/types.ts)，在 `examples/lessons/` 增加 JSON。使用唯一的课程 ID，避免使用生成课程保留的 `les_` 前缀。
2. 在 [网页示范课列表](apps/web/src/lib/sampleLessons.ts) 导入并加入新课，同步更新 [示例测试](examples/lessons/lessons.test.ts) 中的预期数量和 README 中的课数。
3. 运行 `npm test -- examples/lessons/lessons.test.ts`。再从首页打开示范课，检查受力方向、单位、公式、图形标注和讲稿与板书的同步情况。

## 提交改动

请说明解决了什么问题、如何验证。改动代码后可运行 `pnpm typecheck` 和 `npm test`。涉及启动器、网页或播放器时，可按 [开发与打包](README.md#开发与打包) 运行浏览器测试。测试使用本机模拟模型，无需提供云端密钥。

除非另有明确说明，向本项目提交收录的原创贡献按 [Apache License 2.0](LICENSE) 第 5 条处理。请确认你有权提交，遵循 [教学内容许可](CONTENT_LICENSE.md)，并为引入的第三方依赖或素材保留适用声明。
