# 架构说明

dsh-redline 是一个装在 DSH Patent 桌面端里的「指着说」标注插件：在右侧文档审阅稿上用红笔、箭头、圈选和高亮块标注并口述，停止后生成捕获包（语音转写 + 编号标记 + 关键帧），以纯文本引用注入当前会话草稿，再由 Agent 调用 `redline_inspect` / `redline_zoom` 按标记改稿。

## 1. 整体结构

```mermaid
flowchart LR
  subgraph Shell["DSH Patent 桌面端（Electron + Web UI）"]
    subgraph Client["Client 半（lib/client.js，单文件 CJS）"]
      Button["RedlineButton<br/>conversation.input.left"]
      Overlay["RedlineOverlay<br/>shell.overlay"]
      Preview["RedlinePreview<br/>conversation.input.dock"]
      Settings["RedlineSettings<br/>settings.section"]
      Store["state + actions"]
      Audio["audio<br/>16 kHz PCM16 / WAV 分块"]
      Api["host-api"]
      DocTarget["doc-target"]
    end
    subgraph Host["Host 半（lib/index.js，ESM）"]
      Routes["routes<br/>/dsh-redline/*"]
      StoreFS["store<br/>$DSH_HOME/redline/"]
      Finalize["finalize + brief"]
      Transcribe["transcribe<br/>15 s 窗口 / 1 s 重叠"]
      Tools["tools<br/>redline_inspect / redline_zoom"]
      Skill["skill<br/>redline"]
      Helper["RedlineHelper 子进程"]
    end
  end
  Speech["DSH speechToText"]
  Conversation["DSH sessions / conversation<br/>insertQuote"]
  Agent["Agent 与模型"]
  Helper -->|ScreenCaptureKit| Shell
  Button && Overlay && Preview && Settings --> Store
  Store --> Actions
  Actions --> Audio
  Actions --> Api
  Actions --> DocTarget
  Api -->|HTTP + guard header| Routes
  Routes --> StoreFS
  Routes --> Finalize
  Routes -->|permission / request-permission| Helper
  Finalize --> Transcribe
  Transcribe --> Speech
  Finalize --> Helper
  Routes -->|SSE progress| Api
  Actions -->|insertQuote| Conversation
  Tools --> StoreFS
  Skill --> Agent
  Conversation --> Agent
  Agent --> Tools
```

- **Host 半**：`src/index.ts` 与 `src/host/`，负责 HTTP 路由、捕获包原子落盘、清理与启动恢复、分段转写、简报、Agent 工具与内嵌 skill，并管理原生 helper 子进程。
- **Client 半**：`src/client/`，负责槽位注册、录制胶囊与标注浮层、音频采集与 WAV 分块、草稿引用注入与设置页，产物打包成单文件 CJS。
- **原生 helper**：`native/macos/RedlineHelper.swift`，列窗口、按窗口 id 抓 PNG 关键帧并回报帧时间与缩放，并执行屏幕录制权限预检与请求；由 Host 独占生命周期。
- **共享层**：`src/shared/types.ts` 与 `src/shared/http.ts` 定义两半共用的类型、路由前缀、守卫头与请求体/分块上限。

## 2. 组件与槽位

| 槽位 | 组件 | 职责 |
|---|---|---|
| `conversation.input.left` | `RedlineButton` | 唯一入口「红线」按钮；空闲点击开始，录制中点击停止；记录上次会话 id |
| `shell.overlay` | `RedlineOverlay` | 录制胶囊、文档标注浮层与工具条、标记托盘、上传/转写/简报步骤条、失败重试卡、权限提示、Esc 取消确认框、上下文中断弹窗 |
| `conversation.input.dock` | `RedlinePreview` | 绑定会话输入卡片上方的简报预览卡（纯文本复制/关闭） |
| `settings.section` | `RedlineSettings` | 显示当前 `speechToText` 供应商、存储与保留策略、Agent 工具与 skill |

界面 token 与共享样式在 `src/client/theme.ts`：颜色优先读取宿主的 `--dsw-alias-*` CSS 变量，缺失时回退到浅色设计值；图标在 `src/client/RedlineIcons.tsx`。

## 3. 一次捕获的数据流

```mermaid
sequenceDiagram
  autonumber
  participant U as 用户
  participant C as Client
  participant H as Host
  participant N as RedlineHelper
  participant S as speechToText
  participant A as Agent

  U->>C: 点击「红线」
  C->>H: GET /dsh-redline/permission
  H->>N: permission
  Note over C,N: 未授权时用户点「请求授权」→ POST /dsh-redline/permission/request → request-permission（CGRequestScreenCaptureAccess）
  C->>C: 采集麦克风（16 kHz 单声道）
  C->>H: POST /capture/begin
  H-->>C: captureId / 时间轴基准
  loop 每个标记
    C->>H: POST /capture/mark（视口、文档版本、坐标、锚点）
    H->>N: capture 关键帧 PNG
  end
  U->>C: 停止并生成
  C->>H: 分块上传 POST /capture/chunk（<= 2 MiB，base64）
  C->>H: POST /capture/finish
  H->>S: 固定 15 s 窗口（1 s 重叠去重）
  H->>H: 写 transcript.json / summary.md / manifest(ready)
  H-->>C: SSE 进度（transcribe / brief）
  C->>C: insertQuote（草稿含 captureId 时跳过）
  C->>H: POST /capture/injected
  U->>A: 补一句指令发送
  A->>H: redline_inspect / redline_zoom
```

捕获包目录为 `$DSH_HOME/redline/<YYYYMMDD-HHmm-xxxx>/`（目录 `0700`、文件 `0600`）：`manifest.json`、`marks.json`、`audio.wav`、`transcript.json`、`summary.md`、`frames/mark-NN.png`。普通捕获包保留 7 天，`failed` 包保留 24 小时；清理只删除原始捕获包，不删除会话消息。

## 4. 主要模块

| 模块 | 位置 | 说明 |
|---|---|---|
| 插件入口 | `src/index.ts` | 检查 `webServer` 必需服务，注册路由、启动恢复与每小时清理、Agent 工具与 skill |
| 路由 | `src/host/routes.ts` | `/dsh-redline/*` 全部要求 `x-dsh-redline: 1` 与同源 `Origin`；JSON 解析、请求体上限、规范 base64 校验；SSE 进度 |
| 存储 | `src/host/store.ts` | captureId 生成与校验、原子写、分块拼接、manifest 状态、清理与启动恢复 |
| 收尾 | `src/host/finalize.ts` | 标记校验与入库、关键帧抓取与时钟映射、转写/简报生成、重试、`injected` 标记 |
| 转写 | `src/host/transcribe.ts`、`src/host/wav.ts` | 15 s 固定窗口 + 1 s 重叠去重，WAV 解析/切片 |
| 简报 | `src/host/brief.ts` | 标记清单、窗口近似关联、纯文本引用 |
| helper | `src/host/helper.ts`、`native/macos/RedlineHelper.swift` | 查找/启动 helper、权限预检与请求、窗口筛选、抓帧与时间轴换算 |
| 工具与 skill | `src/host/tools.ts`、`src/host/skill.ts` | `redline_inspect` / `redline_zoom` 只接受 captureId 与内部 markId，路径只在捕获根目录内解析 |
| Client 状态与动作 | `src/client/state.ts`、`src/client/actions.ts`、`src/client/index.tsx` | 单活动捕获状态机、上下文锁、失败重试与重传、草稿 `insertQuote` 幂等 |
| Client 采集与网络 | `src/client/audio.ts`、`src/client/host-api.ts` | 麦克风采集、WAV 编码分块、带守卫头的 fetch、SSE 进度流 |
| 文档锚点 | `src/client/doc-target.ts` | 右边栏审阅稿定位、句子裁剪与权利要求号解析 |

## 5. 状态与生命周期

- Client 阶段：`idle → requesting → recording → finalizing → idle`，录制中切换会话、文档或版本进入 `interrupted`，由用户选择保存或丢弃。
- 捕获包 `manifest.status`：`recording → recorded → finalizing → ready → injected`，失败或取消进入 `failed` / `cancelled`；启动恢复把未完成包标 `failed` 且不自动注入。
- 同一窗口同时只允许一个捕获；10 分钟上限自动停止并保留已录内容；Host 重启不遗留孤儿 helper 进程。

## 6. 隐私与安全边界

- 捕获包只写在 `$DSH_HOME/redline/` 内，目录 `0700`、文件 `0600`，先写临时路径再 `rename` 原子落盘。
- 请求体上限 4 MiB、单块上限 2 MiB、块内容必须是规范 base64；HTTP 路由在宿主 `/api` 通道之外，只接受带守卫头的同源请求。
- 转写跟随 DSH 全局 `speechToText` 设置（可能为云端），设置页与录制条显示实际供应商；诊断日志与错误文本不记录转写正文、锚定原文、音频或图像内容。
- 草稿只注入纯文本引用（`insertQuote`），不挂图片附件；关键帧由 Agent 通过工具按需读取。
- 转写与标记按 15 s 窗口近似关联，不承诺逐词对齐；关联不确定的窗口在简报中标注「未关联到标记」。

## 7. 开发与门禁

- 门禁命令：`pnpm run check`（`typecheck + lint + test:coverage + build`）。
- 测试：`tests/` 共 21 份规格覆盖 Host、共享逻辑与 Client 组件/动画流程；`src/**` 的 statements、branches、functions、lines 覆盖率均为 100%，覆盖率门槛固定 100。
- CI：`.github/workflows/ci.yml` 在 macOS runner 上使用 Node 24 与 pnpm 11.28.5 运行 `pnpm run check`。
- 规范与契约：架构约束见 `AGENTS.md`；数据模型与接口见 `src/shared/types.ts`；路线图见 `docs/ROADMAP.md`。
