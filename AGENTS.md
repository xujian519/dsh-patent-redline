# dsh-redline · 开发规范（AGENTS.md）

本文件是本项目规范的**家**，一条规则只在这里写一次，别处只链接。内容取自 DeepSeek Harness（`~/projects/deepseek-harness`）的 `AGENTS.md`、`docs/core-guidelines/`、`docs/defensive-patterns/`、`docs/testing.md` 与 `packages/AGENTS.md`，按「外部单包 DSH 插件」的规模裁剪；与上游一致的条目沿用其原则，宿主特定的约束以本项目 `PLAN.md` 与 `docs/m0-findings.md` 的实测结论为准。

## 1. 项目是什么

装在 DSH Patent 桌面端（`~/projects/deepseek-harness` 的 `dsh-patent` fork）里的「红线」标注捕获插件。一个 npm 包，三块代码、两个入口：

| 半边 | 入口 | 产物 | 运行环境与职责 |
|---|---|---|---|
| Host | `src/index.ts` | `lib/index.js`（ESM，Node） | 捕获状态机、`$DSH_HOME/redline/<id>/` 原子落盘、清理与启动恢复、`/dsh-redline/*` HTTP 路由、调用 `ctx.speechToText`、注册 Agent 工具与内嵌 skill、管理原生 helper |
| Client | `src/client/index.tsx` | `lib/client.js`（单文件 CJS，`window.__ModuleLoader__.load({ id, factory })` 包装） | 输入卡片「红线」按钮（`conversation.input.left`）、录制胶囊与标注浮层（`shell.overlay`）、麦克风与 WAV 分块上传、草稿引用注入、设置分区（`settings.section`） |
| Native helper | `native/macos/RedlineHelper.swift` | `native/macos/build/RedlineHelper`（不入库） | ScreenCaptureKit 列窗口、按窗口 id 抓 PNG 关键帧并回报帧时间与缩放 |

`src/shared/` 是两半共用的纯类型、常量和 HTTP 边界定义；`locales/{zh,en}.json` 是 Client 文案字典；`tests/*.spec.ts` 是 vitest 规格；`docs/` 存方案、实测记录与进度。

数据与契约的权威位置：产品决策与验收见 `PLAN.md`；平台实测与偏离见 `docs/m0-findings.md`；当前进度与缺口见 `docs/progress.md`；Agent 读捕获包的说明在 `docs/redline-skill.md`（与 `src/host/skill.ts` 内嵌文本保持一致）；数据模型与接口在 `src/shared/types.ts`。

## 2. 不可违反的架构约束

**先读这一节再写代码。** 每条都是已经踩过的坑或安全/隐私不变量，修改前先确认影响面。

1. **构建契约固定，产物不手改。** Host 输出 ESM `lib/index.js`；Client 输出单文件 CJS `lib/client.js`，唯一副作用是 `window.__ModuleLoader__.load({ id, factory })`。`tsdown.config.ts` 的 `CLIENT_EXTERNALS` 只允许 `react` / `react/jsx-runtime` / `react-dom` / `react-dom/client` 走 shell 模块表，其余依赖全部内联；插件路由发不了静态资源。`lib/` 是构建产物，永远不手改。

2. **插件入口只用命名导出。** Host 与 Client 都导出 `name` / `inject` / `apply`，**不得混入 default export**（Loader 会丢弃函数插件的命名空间）。Host 必需注入 `webServer`，Client 必需注入 `slots`、`locale`；`speechToText`、`tools`、`skills`、`sessions`、`conversation` 等可选服务一律 `ctx.get(name)` 后做存在性判断，不假设存在、不静默挂半个插件；`webServer` 缺失时 `apply()` 抛错失败。

3. **注册即效应。** 所有注册（路由、定时器、工具、skill、槽位、字典、SSE 订阅）走 `ctx.effect()` / `ctx.inject()` / `ctx.on()` 并返回清理函数；定时器在 disposer 里 `clearInterval`，不留下裸的全局监听器或全局可变单例。卸载后注册必须真正消失。

4. **插件路由自带守卫。** `/dsh-redline/*` 在宿主 `/api` 通道之外，每个请求必须带 `x-dsh-redline: 1` 请求头（`GUARD_HEADER`）并通过同源 `Origin` 校验（`allowed()`），两侧常量统一取自 `src/shared/http.ts`，Host `routes.ts` 与 Client `host-api.ts` 必须逐字一致。请求体上限 `MAX_BODY_BYTES`（4 MiB）、单块上限 `MAX_CHUNK_BYTES`（2 MiB）、块内容必须是规范 base64。不得放宽守卫、上限或 `allowed()`。

5. **边界数据必须校验，工具不接路径。** Host 收到的 HTTP 请求体按 `Record<string, unknown>` 读取后逐字段校验（`validateMarkInput`、`isCaptureId`、`decodeChunk` 等），不做裸断言落盘。`redline_inspect` / `redline_zoom` 只接受 Host 生成的 `captureId`（`cap_YYYYMMDD_HHmm_xxxx`）与内部 `markId`，路径由 `captureDir()` / `captureFilePath()` 在 `$DSH_HOME/redline/` 内解析，拒绝路径穿越与任意本地路径；包不存在或过期统一返回「原始捕获不存在或已过期」，不得报成未知路径或改读其他包。

6. **捕获包是唯一写入面，隐私与权限是硬约束。** 所有文件在 `$DSH_HOME/redline/<id>/`，目录 `0700`、文件 `0600`；先写临时路径再 `rename` 原子落盘。`manifest.status` 只走 `recording → recorded → finalizing → ready → injected` 或 `failed`/`cancelled`；同一窗口同时只允许一个捕获。清理只删原始捕获包（7 天；`failed` 24 小时），绝不删会话消息。诊断日志与错误文本不得记录转写正文、锚定原文、音频或图像内容；不得把环境变量或可预测路径暴露给不可信输出。

7. **草稿投递契约：只调 `insertQuote`，不挂图片附件。** 只有 `ready` 状态才注入；注入前检查 `InputState.draft` 是否已含本次 `captureId`，已含则跳过；注入成功后 Host 才标 `injected`；失败不注入半成品、不重复生成引用。简报是纯文本（captureId、编号标记清单、转写、捕获包目录），关键帧由 Agent 通过 `redline_inspect` / `redline_zoom` 按需读取（`read_image` 仅作兜底）。发送由用户补一句指令后走普通消息，遵守「模型可见 ⟺ 会话日志可重建」。

8. **状态与生命周期有单一所有者。** 捕获状态机 `idle → requestingPermissions → recording → finalizing → ready → injected`（另有 `interrupted` / `cancelled` / `failed`）；同一窗口同时一个捕获，10 分钟上限到限自动停止并保留已录内容。会话或文档 / `documentRevision` 变化立即停止采集并让用户确认保存或丢弃，保存也只投原绑定会话，不静默改投。Host 独占 helper 子进程生命周期，停止、取消、退出时回收，启动恢复把未完成包标 `failed`、不自动注入，重启不得遗留孤儿录制进程。

9. **统一时间轴与近似关联不夸大。** 捕获开始时 Host 下发 `captureId` 与单调时钟基准；Client（`performance.now`）与 helper 各自按单调时钟换算 `tMs`；每个标记记录发生时的视口、滚动、`devicePixelRatio`、内容区尺寸与文档版本，不沿用旧视口。转写固定 15 s 窗口 + 1 s 重叠去重，不按标记硬切；与标记只做近似关联，不确定时在简报与预览中明确标注「落在该时间窗内」，不承诺逐词对齐。

10. **入口按方案 B。** 唯一入口是输入卡片左下角「红线」按钮（`conversation.input.left`），设置走 `settings.section`；**不注册应用菜单、不注册全局快捷键**（`registerMenuItem` 的 group 会成为独立顶层菜单并被宿主 `refreshLocalizedMenus()` 清除）。浮层平时 `pointer-events: none`，点工具后才接管指针，Esc / 取消确认后恢复宿主交互。

11. **文案归 locale。** Client 产品文案经 `locales/zh.json`、`locales/en.json` 字典与 `t()` 输出；新增或改动文案两种语言同批更新，英文用句首大写（sentence case）；不在组件里硬编码产品文案。

12. **类型纪律与注释。** `tsconfig.json` 的严格开关（`strict`、`noImplicitOverride`、`noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`noFallthroughCasesInSwitch`）不得关闭；规格与配置也在检查范围内。`any` 需在行内写理由；封闭联合用穷尽 `switch`，不写 `as unknown` 新用法（存量 `src/index.ts` 的两处 `ctx.inject` 转型与 `tests/tools.spec.ts` 的一处测试替身是历史基线，改到相关代码时优先用有类型的 `ctx.inject()`，不新增同类断言）。注释与 JSDoc 写对调用方有约束力的契约（行为、失败、时序、所有权），不写控制流复述、评审过程或改动历史。

13. **配置与常量。** 安全与协议不变量（15 s 窗口、1 s 重叠、10 分钟上限、2 MiB / 4 MiB、7 天 / 24 小时、`0700` / `0600`）留在源码常量并保持单一定义；确实随部署变化的选项走插件 `Config`（当前 `config: {}`），不要散落成 `DEFAULT_*` 或隐藏的 `?? 默认值`。误配置要响亮失败，缺失依赖不得静默跳过。

14. **运行中的宿主由用户操作。** Host 改动需用户手动重启 DSH Patent 才生效，Client 改动刷新页面即可；代理**不得自行 quit / open 运行中的 DSH Patent**。桌面 profile `~/.dsh/profiles/desktop-runtime` 的 `dsh-redline` link 安装保留由用户决定，改动或卸载前先确认。未获用户要求不 commit、不 push。

## 3. 门禁

一条命令跑完，也可拆开：

```sh
pnpm run check        # = typecheck && lint && test:coverage && build

pnpm run typecheck    # tsc --noEmit -p tsconfig.json（含 src、tests、配置）
pnpm run lint         # oxlint src tests scripts tsdown.config.ts vitest.config.ts
pnpm test             # vitest run（tests/**/*.spec.ts）
pnpm run test:coverage # vitest run --coverage（v8，src/**/*.{ts,tsx}）
pnpm build            # 清理 lib/，再 typecheck + tsdown 产出 Host 与 Client
pnpm build:helper     # 可选：编译 native/macos/build/RedlineHelper
```

| 门禁 | 机器上保证什么 | 家 |
|---|---|---|
| typecheck | 严格开关全开；`src/**/*.ts(x)`、`tests/**/*.ts(x)`、`tsdown.config.ts`、`vitest.config.ts` 全在范围内 | `tsconfig.json` |
| lint | oxlint 规则（typescript、react、react-hooks；correctness 为 error）零错误 | `.oxlintrc.json` |
| test | 规格覆盖 `pipeline`（WAV、转写分段、简报与近似关联、清理与启动恢复、helper 时钟映射）、`routes`（真实 HTTP 路由、守卫、权限预检、SSE、重试与注入标记）、`store` / `store-mint`（落盘、权限、分块拼接、恢复、id 铸造冲突）、`tools`（工具边界与路径限制）、`finalize` / `finalize-error`（标记校验、抓帧、失败与注入）、`helper`（helper 发现、权限预检与抓帧时钟）、`index`（插件挂载、清理、工具与 skill 注册）、`doc-target`（锚点裁剪、权利要求号与 DOM 定位）、Client 规格（`state`、`locales`、`audio`、`host-api`、`RedlineButton` / `RedlinePreview` / `RedlineSettings` / `RedlineOverlay`、`index` 流程与 `client-env`）；全量 `src/**` 覆盖率 statements/branches/functions/lines 100%（门槛 100；`actions.ts` / `props.ts` / `shared/types.ts` 为纯类型文件，无可执行语句） | `vitest.config.ts`、`tests/` |
| build | Host ESM 与 Client CJS 双面构建成功，Client 包装与外部依赖契约成立 | `tsdown.config.ts` |
| CI | GitHub Actions `check (macOS)` 跑 `pnpm run check`（push/PR） | `.github/workflows/ci.yml` |

**已知缺口（诚实列出，不要当成已完成）：**

1. 全量 `src/**` 覆盖率已达 100%（W4），门槛固定 100/100/100/100；CI 工作流已加入但远程仓库与 `main` 分支保护尚未建立，首次 push 后确认 Actions 运行结果。
2. 负控制按人工三步执行（引入回归 → 确认变红 → 回退），结果记入 `docs/progress.md`；W2–W4 已对 lint 与覆盖率门槛做负控，改 `tsconfig.json` 或构建配置时按同法执行。
3. Client 组件已有 jsdom 自动化测试；真机视觉走查仍依赖用户重启 DSH Patent 后手工走查，涉及 Client 的改动必须列出用户可执行的验收步骤，并说明哪部分没验证。
4. 原生 helper 的真机项（TCC 权限归属、多显示器、异常退出回收）不在自动化门禁内，结果记入 `docs/m0-findings.md` / `docs/progress.md`。

规则：完成前跑与改动面相称的门禁，只报告真正运行过的命令；`pnpm test` 通过不等于 Client 真机通过。改门禁本身必须按三步走（引入回归 → 确认变红 → 回退）。

## 4. 测试哲学

1. **真实现优先**：只 mock 昂贵或非确定边界（时钟、`speechToText`、helper 进程），路由测试起真 HTTP 服务器并打真 socket，存储测试用真实临时目录与真实文件权限。
2. **测真实入口与外部世界**：断言磁盘上读回的字节与 `0600`/`0700` 权限、断言响应状态码与错误文本、断言重试后草稿/状态的变化，不依赖被测对象的自述；测试自己创建并清理临时目录与端口，即使失败也要回收。
3. **测行为，不测实现细节**：用例描述可观察的行为（幂等、恢复、清理只删目标目录、越权路径被拒、不注入半成品）；过时行为的测试随行为一起改，并在说明里写原因。
4. **边界用例优先**：超限请求体、非规范 base64、非法 id、路径穿越、过期包、`endMs < tMs`、到达时间超容差、清理窗口边界、启动恢复不注入。
5. **不可达状态交给类型**：能用联合类型排除的组合（如 `manifest.status` 分支、进度阶段）不要靠每个消费者重复防守；确实要防守的分支补一条走真实入口的测试。

## 5. 决策记录与文档

非平凡变更（改行为、架构、对外契约、捕获包格式、清理策略、入口或权限策略）在同一批改动里更新相关文档，并写一条决策记录到 `docs/notes/{proposed|implemented|rejected}/<yyyy-mm-dd>-<topic>.md`：

```markdown
# Note: <标题>

Status: implemented

## Problem
<不依赖解决方案也能读懂的问题>

## Decision
<已落地的现实，现在时>

## Alternatives considered
- **方案 A** — 为什么落选
- **方案 B** — 为什么落选

## Consequences
<换来了什么，付出了什么>
```

`## Alternatives considered` 是强制的；一条 note 不改写成另一个决策，另写一条并交叉链接。机械性/本地小改免写，但以下必须同批更新：

- `README.md`：当前状态、已知偏离与运行方式；
- `docs/progress.md`：完成项、已跑门禁与结果、待办勾选；
- `PLAN.md`：产品决策或验收口径变化（改前先与用户确认）；
- `docs/m0-findings.md`：新的平台实测结论与偏离；
- `docs/redline-skill.md` 与 `src/host/skill.ts` 的 `REDLINE_SKILL`：Agent 说明必须一致；
- `locales/zh.json` 与 `locales/en.json`：文案成对更新。

文档写当前事实，不写变更叙事；每段一个物理行；一个事实只有一个家，别处链接过来。代码注释和 JSDoc 用直接、具体的词，不写比喻。

## 6. 边界

- **always**：先读 §2 再改代码；改行为同批更新测试与文档；改门禁带负控制；提交前跑 `pnpm run check`（或与改动面相称的门禁）并如实报告；Client 改动给出用户真机验收步骤。
- **ask first**：改 Host / Client 契约（路由前缀、守卫头、请求/响应字段、草稿注入方式、`captureId` / `markId` 格式）；改捕获包文件布局或清理策略；引入新的运行时或 Client 依赖；放宽任何守卫、上限、权限或安全不变量；改 `PLAN.md` 的锁定决策；commit / push / 发布 / 改动桌面 profile。
- **never**：提交 secrets；在 `lib/` 或构建产物里手改代码；绕过 `ctx.effect` 做注册；给草稿挂图片附件或调用草稿附件接口；让工具接受任意路径；在日志或错误里写转写正文、锚定原文、音频或图像内容；把 Client 文案硬编码进组件；新增 `as unknown`；自行 quit / open 运行中的 DSH Patent。

## 7. 已知偏离与缺口（不要当成已完成）

详见 `docs/progress.md` 的「已知偏离 / 缺口」：

- 屏幕录制权限已做 fail-closed 预检（helper `permission` + Host `GET /dsh-redline/permission` + `begin` 服务端强制校验）；真机确认 TCC 归属 DSH Patent（`com.deepseek.harness`），授权与拒绝两条路径均已验证。
- 预览卡注册在公开槽位 `conversation.input.dock`（仅在绑定会话的输入卡片上方显示）；引用 chip 移除由宿主 composer 的 `QuoteNode` remove 命令承担，插件不另做移除按钮。
- 上传通道因 typert Remote 外部单包不可用回退为同源 HTTP 路由。
- 时间轴抓帧时间为标记结束时刻估算：偏移按 list/capture 调用区间交集中点换算，未做专门真机抽测（由日常使用与 M3 前抽测覆盖）。
- 真实文档锚点已改为 caret 句子裁剪并可解析 `claimNumber`，但 `paragraphId` / `figureId` 语义锚点仍缺（PDF.js 文本层无段落 id），主要靠关键帧定位，待 M4 接工作台 geometry.anchors。
- M3（连续录屏、contact sheet、`redline_frames`、视频设置）未开始。

以上缺口在补齐并验收前，不得在 README、说明或回复中描述为已支持。
