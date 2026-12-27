# dsh-redline（红线）

DSH Patent 的「指着说」标注插件：在审阅稿上用红笔/箭头/圈选/高亮块标注并口述，停止后生成捕获包（转写 + 编号标记 + 关键帧），以纯文本引用注入当前会话草稿，再由 Agent 按需读取关键帧改稿。

方案见 [PLAN.md](./PLAN.md)（v2.3），UI 原型见 [docs/prototypes/2026-12-27-redline-ui.html](./docs/prototypes/2026-12-27-redline-ui.html)，M0/M1 可行性记录见 [docs/m0-findings.md](./docs/m0-findings.md)，固定回归基线见 [docs/baseline.md](./docs/baseline.md)，开发进度与待办见 [docs/progress.md](./docs/progress.md)。

## 当前状态（M1/M2 可用，日常使用持续验证）

- Host（`src/index.ts`、`src/host/`）：`webServer` 路由 `/dsh-redline/*`（health、SSE ready/progress、settings、begin/chunk/finish/cancel/mark/undo/retry/injected）；`$DSH_HOME/redline/` 原子落盘（目录 0700 / 文件 0600）；启动恢复（未完成包标 `failed`）；启动 + 每小时清理（普通 7 天、`failed` 24 小时）；固定 15 s 窗口（1 s 重叠去重）调用 DSH 全局 `speechToText`；注册 `redline_inspect` / `redline_zoom` 工具与内嵌 skill `redline`；不注册应用菜单（方案 B）。
- Client（`src/client/`）：输入卡片左下角「红线」按钮（`conversation.input.left`，唯一入口）；录制胶囊与标注浮层（`shell.overlay`）：四类标注工具 + 标记托盘 + 撤销、计时/标记数/停止/取消、处理进度（含转写预计剩余）、失败重试卡、权限提示、Esc/取消确认框、上下文切换中断弹窗；简报预览卡（`conversation.input.dock`，仅在绑定会话输入卡片上方显示）；设置分区（`settings.section`）显示实际转写供应商；自动 `insertQuote`（draft 含 captureId 幂等）并标记 `injected`。
- 原生 helper（`native/macos/RedlineHelper.swift`）：ScreenCaptureKit 列窗口与按窗口 id 抓 PNG（编译命令见 `docs/m0-findings.md` §2.4；`pnpm build:helper`）。
- 已知偏离/缺口（详见 docs/progress.md）：typert Remote 回退同源 HTTP；抓帧时间为标记结束时刻估算（偏移按 list/capture 调用区间交集中点）；抓帧逐标记同步、无 finalizing 阶段；未做 M3 录屏。屏幕录制权限已前置校验（fail-closed）：未授权不开始录制、不创建捕获包；TCC 归属已真机确认属于 DSH Patent（`com.deepseek.harness`），授权与拒绝两条路径均已真机验证。

## 开发

开发规范与架构约束见 [AGENTS.md](./AGENTS.md)。

```bash
pnpm install
pnpm build        # 生成 lib/index.js 与 lib/client.js
pnpm build:helper # 编译 native/macos/build/RedlineHelper（需要 Xcode Command Line Tools）
pnpm test
pnpm run lint
pnpm run test:coverage
pnpm run check    # typecheck + lint + test:coverage + build
```

## 安装到 DSH Patent 桌面端

前置条件：

- macOS（ScreenCaptureKit；屏幕录制与麦克风权限授予 DSH Patent）
- Node.js >= 24.9、pnpm 11.28.5
- DSH Patent 0.4.x（`engines.dsh` 要求 `>=0.4.0-alpha.1 <0.5.0`）。当前公开桌面 Release（`0.2.1-alpha.3`）不满足该范围，需从源码运行：

```bash
git clone https://github.com/xujian519/dsh-patent.git
cd dsh-patent
pnpm install
pnpm run build
pnpm run start:desktop
```

安装插件（以桌面 profile `desktop-runtime` 为例，三选一）：

```bash
# 1. npm（v0.1.0 发布后可用）
dsh plugin --profile desktop-runtime add dsh-redline-plugin

# 2. GitHub Release tarball
dsh plugin --profile desktop-runtime add ./dsh-redline-plugin-0.1.0.tgz

# 3. 本地源码
git clone https://github.com/xujian519/dsh-redline.git
cd dsh-redline && pnpm install && pnpm build
dsh plugin --profile desktop-runtime add ./
```

没有全局 `dsh` 命令时，在 DSH Patent 源码目录用 `pnpm dsh plugin ...` 代替。npm 与 tarball 安装不带编译产物，安装后在插件目录执行 `pnpm build:helper`。首次使用按系统提示在「系统设置 → 隐私与安全性」为 DSH Patent 授予屏幕录制与麦克风权限。Host 改动需重启 DSH Patent 生效，Client 改动刷新页面即可。

## 作者与协议

- 作者：徐健（GitHub [@xujian519](https://github.com/xujian519)）
- 协议：MIT，详见 [LICENSE](./LICENSE)
