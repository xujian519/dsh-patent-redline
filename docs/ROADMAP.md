# 路线图

路线图按版本列出当前能力与后续方向；优先级会随使用反馈调整，未列入的项目不代表承诺。

## v0.1（当前首版范围）

- **核心捕获**：输入卡片「红线」按钮、录制胶囊与标注浮层、红笔/箭头/圈选/高亮块四类标记与编号托盘、15 s 固定窗口转写（1 s 重叠去重）、纯文本简报预览与 `insertQuote` 幂等注入。
- **Agent 能力**：`redline_inspect` / `redline_zoom` 工具与内嵌 `redline` skill；关键帧按需读取。
- **安全与隐私**：`$DSH_HOME/redline/` 原子落盘（`0700`/`0600`）、7 天与 `failed` 24 小时清理、启动恢复、屏幕录制权限 fail-closed 预检、捕获包只接受 Host 生成的 `captureId`。
- **体验**：DSH `--dsw-alias-*` token 主题、红笔品牌元素、上传/转写/简报步骤条、失败重试、权限提示、Esc 取消确认与上下文中断弹窗。
- **工程门禁**：lint、覆盖率 100% 门槛、macOS CI 工作流、issue/PR 模板与贡献指南。

## v0.2（M3：连续录屏）

- 主窗口连续录屏与 contact sheet，新增 `redline_frames` 工具与视频设置；方案见 `docs/notes/proposed/2026-12-27-m3-continuous-recording.md`。

## 后续方向

- **兼容官方 DSH**：在保持 DSH Patent 体验的前提下，评估向官方 DeepSeek Harness 通用化的适配层与安装说明。
- **专利语义锚定（M4）**：接入工作台 `geometry.anchors`，补齐 `paragraphId` / `figureId` 语义锚点，减少对关键帧定位的依赖。
- **跨平台 helper**：Windows / Linux 的窗口抓取替代实现；当前 helper 仅支持 macOS ScreenCaptureKit。
- **质量与社区**：远程仓库启用 `main` 分支保护与必过 CI 检查；清理现有 lint 警告；补充真机录屏演示与更多合成样例。
