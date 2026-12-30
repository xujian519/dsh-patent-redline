# dsh-patent-redline（红线）

**深则无隙**

中文 | [English](./README.en.md)

[![CI](https://github.com/xujian519/dsh-patent-redline/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/xujian519/dsh-patent-redline/actions/workflows/ci.yml)
![coverage](https://img.shields.io/badge/coverage-100%25-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)
![platform](https://img.shields.io/badge/platform-macOS-lightgrey)

**DSH Patent 的红线与口述批注插件：在专利审阅稿上圈画并口述，把带编号的红线批注连同关键帧交给 Agent 按标记改稿。**

![红线录制演示（合成审阅稿）](docs/assets/demo.gif)

## 30 秒看懂

1. 打开说明书附图或申请文件审阅稿，点击输入框左下角「红线」开始录制。
2. 在右侧文档上用红笔、箭头、圈选或高亮块标注位置，同时口述修改意见。
3. 停止后生成捕获包（15 s 窗口转写 + 带编号标记清单 + 关键帧），以纯文本引用注入当前会话草稿。
4. 补一句指令发送，Agent 通过 `redline_inspect` / `redline_zoom` 按标记定位并改稿。

## 功能特性

- **指着说**：四类标注工具（红笔、箭头、圈选、高亮块）+ 撤销 + 编号标记；录制胶囊显示计时、标记数与处理进度。
- **可追溯证据链**：每次捕获落盘为一个捕获包（`manifest.json`、`marks.json`、`audio.wav`、`transcript.json`、`summary.md`、`frames/`），标记与语音按 15 s 窗口近似关联，关键帧由 Agent 按需读取。
- **Agent 能力**：Host 注册 `redline_inspect` / `redline_zoom` 工具与内嵌 `redline` skill；工具只接受 Host 生成的 `captureId` 与内部 `markId`，拒绝任意路径。
- **隐私边界**：本地存储（目录 `0700`、文件 `0600`，普通包保留 7 天、`failed` 包保留 24 小时），诊断日志不记录转写正文、锚定原文、音频或图像内容；草稿只注入纯文本引用，不挂图片附件。
- **贴合宿主**：颜色优先跟随 DSH `--dsw-alias-*` token，支持浅色/深色主题；录制胶囊、浮层、权限提示与确认弹窗都有明确的状态反馈。

## 界面截图

以下截图与 GIF 使用合成审阅稿 `tests/fixtures/review/`，由插件前端组件渲染。

| 录制中 | 生成中 |
|---|---|
| ![录制中](docs/assets/screenshot-recording.png) | ![生成中](docs/assets/screenshot-finalizing.png) |

| 简报预览卡 | 设置分区 |
|---|---|
| ![简报预览](docs/assets/screenshot-preview.png) | ![设置分区](docs/assets/screenshot-settings.png) |

| 屏幕录制权限提示 | 深色主题 |
|---|---|
| ![权限提示](docs/assets/screenshot-notice.png) | ![深色主题](docs/assets/screenshot-dark.png) |

## 安装

### 前置条件

- macOS（ScreenCaptureKit；屏幕录制与麦克风权限授予 DSH Patent）
- Node.js >= 24.9、pnpm 11.28.5、Xcode Command Line Tools（仅从源码安装或自行编译 helper 时需要；Release tarball 与 npm 包已随附 Apple Silicon 预编译 helper）
- DSH Patent 0.4.x（`engines.dsh` 要求 `>=0.4.0-alpha.1 <0.5.0`）。当前公开桌面 Release（`0.2.1-alpha.3`）不满足该范围，需从源码运行：

```bash
git clone https://github.com/xujian519/dsh-patent.git
cd dsh-patent
pnpm install
pnpm run build
pnpm run start:desktop
```

### 安装插件

以桌面 profile `desktop-runtime` 为例，推荐直接用 GitHub Release tarball（一条命令，包内已含 `lib/` 构建产物与 Apple Silicon 预编译 helper）：

```bash
# 1. GitHub Release tarball（推荐）
dsh plugin --profile desktop-runtime add https://github.com/xujian519/dsh-patent-redline/releases/download/v0.1.0/dsh-patent-redline-0.1.0.tgz

# 2. npm（首次发布后可用；包名为 dsh-patent-redline）
dsh plugin --profile desktop-runtime add dsh-patent-redline

# 3. 本地源码
git clone https://github.com/xujian519/dsh-patent-redline.git
cd dsh-patent-redline && pnpm install && pnpm build && pnpm build:helper
dsh plugin --profile desktop-runtime add ./
```

没有全局 `dsh` 命令时，在 DSH Patent 源码目录用 `pnpm dsh plugin ...` 代替；操作 `desktop-runtime` profile 需先启动并完全退出桌面端。Release tarball 与 npm 包已包含 `lib/` 与 `native/macos/build/RedlineHelper`（Apple Silicon），安装后无需本地构建；Intel Mac 或其他架构请从源码运行 `pnpm build:helper` 后安装，或用 `REDLINE_HELPER_PATH` 指向自编 helper。首次使用按系统提示在「系统设置 → 隐私与安全性」为 DSH Patent 授予屏幕录制与麦克风权限；若 DSH Patent 重新构建后屏幕录制权限失效，在红线权限提示里点「请求授权」触发系统弹窗，再到系统设置中重新允许 DSH Patent。Host 改动需重启 DSH Patent 生效，Client 改动刷新页面即可。

## 隐私与安全边界

- 捕获包只写在 `$DSH_HOME/redline/<captureId>/` 内，目录 `0700`、文件 `0600`，先写临时路径再 `rename` 原子落盘；清理只删除原始捕获包，不删除会话消息。
- `/dsh-redline/*` 路由在宿主 `/api` 通道之外，每个请求必须携带 `x-dsh-redline: 1` 并通过对同源 `Origin` 的校验；请求体上限 4 MiB、单块上限 2 MiB、块内容必须是规范 base64。
- 转写跟随 DSH 全局 `speechToText` 设置（可能为云端），录制条与设置页显示当前实际供应商；提交 issue 或演示时请只使用合成样例并脱敏路径。
- 屏幕录制权限采用 fail-closed 预检：未授权不会开始录制、不会创建捕获包，也不会退化为无关键帧捕获；权限提示里的「请求授权」通过 helper 调用 `CGRequestScreenCaptureAccess` 触发系统弹窗并登记当前 ad-hoc 签名，供重新构建后的 DSH Patent 重新授权。

## 架构

插件由三块组成：**Host 半**（路由、捕获包存储、转写与简报、Agent 工具与 skill、helper 生命周期）、**Client 半**（槽位组件、标注浮层、音频采集、草稿注入）和 **macOS 原生 helper**（ScreenCaptureKit 列窗口与抓帧）。完整数据流、模块表与状态机见 [docs/architecture.md](./docs/architecture.md)。

```mermaid
flowchart LR
  Button["红线按钮 / 标注浮层"] --> Actions["Client actions + state"]
  Actions -->|HTTP + guard| Routes["Host /dsh-redline/*"]
  Routes --> Store["捕获包 $DSH_HOME/redline/"]
  Routes --> Transcribe["15 s 窗口转写"]
  Transcribe --> Speech["DSH speechToText"]
  Routes --> Helper["RedlineHelper（抓帧）"]
  Routes -->|SSE 进度| Actions
  Actions -->|insertQuote| Draft["会话草稿（纯文本引用）"]
  Draft --> Agent["Agent → redline_inspect / redline_zoom"]
  Agent --> Store
```

## 当前状态与路线图

**v0.1（M1/M2 可用）**：输入卡片「红线」按钮、录制胶囊与标注浮层、四类标记与托盘、15 s 窗口转写、简报预览与 `insertQuote` 幂等注入、`redline_inspect` / `redline_zoom` 与内嵌 skill、失败重试、权限预检、启动恢复与清理、token 主题与红笔品牌元素。

已知限制与待办（详见 [docs/ROADMAP.md](./docs/ROADMAP.md)）：

- 仅支持 macOS；外部安装依赖从源码运行 DSH Patent 0.4.x 桌面端，兼容官方 DSH 在路线图中。
- 抓帧时间为标记结束时刻估算，转写与标记按 15 s 窗口近似关联；`paragraphId` / `figureId` 语义锚点待 M4 接入工作台 `geometry.anchors`。
- M3（连续录屏、contact sheet、`redline_frames`、视频设置）尚未实现。
- 远程仓库 CI Actions 已运行；`main` 分支保护待配置。

## 开发与门禁

```bash
pnpm install
pnpm build         # 生成 lib/index.js 与 lib/client.js
pnpm build:helper  # 编译 native/macos/build/RedlineHelper
pnpm pack          # prepack 构建 lib/ 与 helper 并产出分发包
pnpm test
pnpm run lint
pnpm run test:coverage
pnpm run check     # typecheck + lint + test:coverage + build
```

`tests/` 共 20 份规格覆盖 Host 路由/存储/转写/工具/helper 与 Client 组件/动作流程；`src/**` 覆盖率门槛为 statements、branches、functions、lines 100%；CI 在 macOS runner 上运行 `pnpm run check`。开发规范与架构约束见 [AGENTS.md](./AGENTS.md)，架构说明见 [docs/architecture.md](./docs/architecture.md)。

## 文档

- [架构说明](./docs/architecture.md)
- [路线图](./docs/ROADMAP.md)
- [Agent 读捕获包说明](./docs/redline-skill.md)
- [贡献指南](./CONTRIBUTING.md)

## 作者与协议

- 作者：徐健（GitHub [@xujian519](https://github.com/xujian519)）
- 协议：MIT，详见 [LICENSE](./LICENSE)
