# dsh-patent-redline

**深则无隙** · *deep understanding, seamless fit*

[中文](./README.md) | English

[![CI](https://github.com/xujian519/dsh-patent-redline/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/xujian519/dsh-patent-redline/actions/workflows/ci.yml)
![coverage](https://img.shields.io/badge/coverage-100%25-brightgreen)
![license](https://img.shields.io/badge/license-MIT-blue)
![platform](https://img.shields.io/badge/platform-macOS-lightgrey)

**The redline and voice-annotation plugin for DSH Patent: draw on a patent review draft and speak your changes, then hand the numbered marks and keyframes to the agent for revision.**

![Redline recording demo (synthetic review draft)](docs/assets/demo.gif)

## In 30 seconds

1. Open an office-action response or patent review draft, then click **Redline** at the bottom-left of the composer.
2. Draw on the document with pen, arrow, region or highlight marks while speaking your instructions.
3. On stop, Redline builds a capture pack (15 s window transcription, numbered marks, keyframes) and injects a plain-text quote into the current draft.
4. Add one instruction and send; the agent uses `redline_inspect` / `redline_zoom` to read the marks and revise the draft.

## Features

- **Point and speak**: four mark tools (pen, arrow, region, highlight), undo, numbered marks, recording capsule with timer, mark count and progress.
- **Traceable evidence**: each capture is stored as a pack (`manifest.json`, `marks.json`, `audio.wav`, `transcript.json`, `summary.md`, `frames/`). Marks and speech are approximately associated by fixed 15 s windows (1 s overlap deduplicated); keyframes are read on demand by the agent.
- **Agent tools**: Host registers `redline_inspect` / `redline_zoom` and an embedded `redline` skill. Tools accept only Host-minted `captureId` and internal `markId`, never arbitrary paths.
- **Privacy by construction**: local storage (dirs `0700`, files `0600`; packs kept 7 days, `failed` packs 24 hours), no transcript/anchor/audio/image content in diagnostic logs, and plain-text quotes only (no image attachments).
- **Fits the shell**: colors follow DSH `--dsw-alias-*` tokens with light/dark support; capsules, overlays, permission notices and dialogs provide explicit state feedback.

## Screenshots

Screenshots and GIF use the synthetic review draft under `tests/fixtures/review/` and render the plugin's front-end components.

| Recording | Finalizing |
|---|---|
| ![Recording](docs/assets/screenshot-recording.png) | ![Finalizing](docs/assets/screenshot-finalizing.png) |

| Brief preview | Settings |
|---|---|
| ![Brief preview](docs/assets/screenshot-preview.png) | ![Settings](docs/assets/screenshot-settings.png) |

| Screen permission notice | Dark theme |
|---|---|
| ![Permission notice](docs/assets/screenshot-notice.png) | ![Dark theme](docs/assets/screenshot-dark.png) |

## Install

### Prerequisites

- macOS (ScreenCaptureKit; grant Screen Recording and Microphone to DSH Patent)
- Node.js >= 24.9, pnpm 11.28.5, Xcode Command Line Tools (needed only for source installs or building the helper yourself; the Release tarball and npm package ship a prebuilt Apple Silicon helper)
- DSH Patent 0.4.x (`engines.dsh` requires `>=0.4.0-alpha.1 <0.5.0`). The latest public desktop release (`0.2.1-alpha.3`) does not satisfy this range; run it from source:

```bash
git clone https://github.com/xujian519/dsh-patent.git
cd dsh-patent
pnpm install
pnpm run build
pnpm run start:desktop
```

### Install the plugin

Using the desktop profile `desktop-runtime` as an example, the recommended path is the GitHub Release tarball (one command; it ships `lib/` build outputs and a prebuilt Apple Silicon helper):

```bash
# 1. GitHub Release tarball (recommended)
dsh plugin --profile desktop-runtime add https://github.com/xujian519/dsh-patent-redline/releases/download/v0.1.0/dsh-patent-redline-0.1.0.tgz

# 2. npm (after the first publish; package name is dsh-patent-redline)
dsh plugin --profile desktop-runtime add dsh-patent-redline

# 3. Local checkout
git clone https://github.com/xujian519/dsh-patent-redline.git
cd dsh-patent-redline && pnpm install && pnpm build && pnpm build:helper
dsh plugin --profile desktop-runtime add ./
```

If `dsh` is not on your PATH, run `pnpm dsh plugin ...` inside the DSH Patent checkout; start and fully quit the desktop app before editing the `desktop-runtime` profile. The Release tarball and npm package include `lib/` and `native/macos/build/RedlineHelper` (Apple Silicon), so no local build is needed; on Intel Macs or other architectures, build the helper from source with `pnpm build:helper` before installing, or point `REDLINE_HELPER_PATH` at your own helper. On first use, grant Screen Recording and Microphone to DSH Patent in System Settings → Privacy & Security; if Screen Recording stops working after DSH Patent is rebuilt, click Request access in the Redline permission notice to trigger the system prompt, then enable DSH Patent again in System Settings. Host changes require restarting DSH Patent; Client changes only need a page refresh.

## Privacy and security boundaries

- Capture packs live only under `$DSH_HOME/redline/<captureId>/` with dirs `0700` and files `0600`, written atomically via temp path + `rename`; cleanup deletes only raw capture packs, never session messages.
- `/dsh-redline/*` routes live outside the shell `/api` channel and require `x-dsh-redline: 1` plus a same-origin `Origin` check; request body limit 4 MiB, chunk limit 2 MiB, canonical base64 only.
- Transcription follows the DSH global `speechToText` setting (possibly cloud); the capsule and settings page show the actual provider. Use only synthetic fixtures in issues and demos and redact local paths.
- Screen Recording permission is preflighted fail-closed: without permission no capture starts, no pack is created, and the plugin never degrades to a keyframe-less pack; Request access in the permission notice invokes `CGRequestScreenCaptureAccess` through the helper to prompt macOS and register the current ad-hoc signature, so a rebuilt DSH Patent can be authorized again.

## Architecture

The plugin has three parts: the **Host half** (routes, capture-pack storage, transcription and brief, agent tools and skill, helper lifecycle), the **Client half** (slot components, annotation overlay, audio capture, draft injection) and the **macOS native helper** (ScreenCaptureKit window listing and keyframes). See [docs/architecture.md](./docs/architecture.md) for data flow, module tables and state machines.

```mermaid
flowchart LR
  Button["Redline button / overlay"] --> Actions["Client actions + state"]
  Actions -->|HTTP + guard| Routes["Host /dsh-redline/*"]
  Routes --> Store["Capture packs $DSH_HOME/redline/"]
  Routes --> Transcribe["15 s window transcription"]
  Transcribe --> Speech["DSH speechToText"]
  Routes --> Helper["RedlineHelper (keyframes)"]
  Routes -->|SSE progress| Actions
  Actions -->|insertQuote| Draft["Session draft (plain-text quote)"]
  Draft --> Agent["Agent → redline_inspect / redline_zoom"]
  Agent --> Store
```

## Status and roadmap

**v0.1 (M1/M2 usable)**: Redline composer button, recording capsule and annotation overlay, four mark tools and tray, 15 s window transcription, brief preview and idempotent `insertQuote` injection, `redline_inspect` / `redline_zoom` plus embedded skill, retry, permission preflight, startup recovery and cleanup, token-based theme and red-pen brand elements.

Known limits and next steps (see [docs/ROADMAP.md](./docs/ROADMAP.md)):

- macOS only; external installs currently need a source-run DSH Patent 0.4.x desktop; generic DSH compatibility is on the roadmap.
- Keyframe time is estimated at mark end, and marks/transcription are approximately associated by 15 s windows; `paragraphId` / `figureId` semantic anchors (M4) await workbench `geometry.anchors`.
- M3 (continuous recording, contact sheet, `redline_frames`, video settings) is not implemented yet.
- CI Actions run on the remote repository; `main` branch protection is still to be configured.

## Development and gates

```bash
pnpm install
pnpm build         # build lib/index.js and lib/client.js
pnpm build:helper  # build native/macos/build/RedlineHelper
pnpm pack          # prepack builds lib/ and the helper, then packs the tarball
pnpm test
pnpm run lint
pnpm run test:coverage
pnpm run check     # typecheck + lint + test:coverage + build
```

`tests/` has 20 specs covering Host routes/store/transcription/tools/helper and Client components/action flows; the `src/**` coverage gate is 100% for statements, branches, functions and lines; CI runs `pnpm run check` on a macOS runner. Development rules and architecture constraints live in [AGENTS.md](./AGENTS.md) (Chinese) and [docs/architecture.md](./docs/architecture.md).

## Docs

- [Architecture](./docs/architecture.md)
- [Roadmap](./docs/ROADMAP.md)
- [Agent capture guide](./docs/redline-skill.md)
- [Contributing](./CONTRIBUTING.md)

## Author and license

- Author: 徐健 (GitHub [@xujian519](https://github.com/xujian519))
- License: MIT, see [LICENSE](./LICENSE)
