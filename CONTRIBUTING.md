# 贡献指南

欢迎提 issue 与 pull request。开始前请先读 [AGENTS.md](./AGENTS.md) 的架构约束与隐私边界。

## 开发环境

- macOS（原生 helper 依赖 ScreenCaptureKit）
- Node.js >= 24.9、pnpm 11.28.5
- 开发规范、架构约束与决策流程见 [AGENTS.md](./AGENTS.md)

```bash
pnpm install
pnpm run check   # typecheck + lint + test:coverage + build
pnpm build:helper
```

## 提交要求

- PR 必须通过 CI 的 `check (macOS)` 任务。
- 行为变化同步更新测试与文档；非平凡变更在本地补一条决策记录（`docs/notes/{proposed|implemented|rejected}/`，不入库）。
- Client 改动在 PR 里列出真机走查步骤与未验证项。
- 配置文件、脚本与测试都在类型检查范围内，不放宽 `tsconfig.json` 的严格开关。

## 隐私红线

- issue、截图、录屏与测试夹具只使用合成样例（参考 `tests/fixtures/review/`）。
- 不提交真实案卷、客户信息、密钥、转写正文、锚定原文、音频或图像内容。
- 公开日志与错误文本中对路径与个人信息脱敏。

## 许可

提交 pull request 即表示同意以 MIT 协议（见 [LICENSE](./LICENSE)）发布你的贡献。
