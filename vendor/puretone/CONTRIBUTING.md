# Contributing to 听屿 · MELUNE

感谢你对 **听屿 · MELUNE** 的关注与支持！无论你是修复 Bug、优化三端音频引擎、打磨界面细节，还是完善多语言翻译与文档，都非常欢迎参与共建。  
Thank you for your interest in **MELUNE**! Bug fixes, audio engine improvements, UI polish, translations, and documentation PRs are all warmly welcome.

---

## 核心设计原则 / Core Design Principles

在提交 PR 或发起功能提案前，请了解 MELUNE 坚守的五条底线：

1. **纯净本地、零遥测零后端（Pure On-Device & Privacy First）**：绝不引入第三方广告、埋点 SDK 或中心化中转服务器。所有网络交互均在设备端直连完成。
2. **苹果克制美学（Apple HIG Restraint）**：坚持高对比度、清晰排版层级与克制的液态玻璃材质。我们认真倾听每一个真实痛点，但界面布局以整体审美自洽为先，不堆砌杂乱控件。
3. **Android 低版本 WebView 强兼容（Chromium 80+ CSS Guard）**：生产 CSS 必须通过 `CSS_GUARD` 检查，禁止未降级的 `@layer`、`:where(`、`.dark *`、`oklch(` / `oklab(`。
4. **双端签名与永久身份不可更改**：严禁改动 Android `applicationId ("com.xhd2005.puretone")`、Tauri `identifier` 与 Windows 凭据服务名，保证全版本无缝覆盖升级。
5. **测试护航（Test-Backed Changes）**：新功能与 Bug 修复须附带对应的 Vitest / Kotlin JUnit / Rust `cargo test` 回归测试。

---

## 开发环境要求 / Prerequisites

| 平台 / Platform | 环境要求 / Requirements |
| --- | --- |
| **Frontend (Shared)** | Node.js `>= 22`, pnpm `9` (`corepack enable`) |
| **Android (Mobile & Tablet)** | JDK `21` (Temurin), Android SDK `35` (Build Tools `35.0.0`) |
| **Windows / Desktop (Tauri v2)** | Rust stable toolchain, Visual Studio Build Tools (MSVC), WebView2 Runtime |

---

## 快速上手 / Quick Start

```bash
# 1. 克隆仓库（含子模块）/ Clone with submodules
git clone --recursive https://github.com/HaydenXue/puretone.git
cd puretone

# 2. 安装前端依赖 / Install dependencies
pnpm install --frozen-lockfile

# 3. 本地 Web 预览调试 / Run dev server
pnpm dev

# 4. 运行类型检查与前端测试 / Typecheck & unit tests
pnpm typecheck
pnpm test
pnpm build
```

### Android 本地构建与测试
```bash
pnpm build
npx cap sync android
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

### Windows PC (Tauri v2) 本地调试与测试
```bash
# 运行 Rust 音频 / 接力 / 存储单元测试
cargo test --manifest-path src-tauri/Cargo.toml

# 启动桌面端热重载开发窗口
pnpm desktop:dev
```

---

## 提交 PR 流程 / Pull Request Workflow

1. **Fork 本仓库** 并基于 `main` 创建语义化分支（如 `fix/sleep-timer-doze`、`feat/desktop-shortcut`）。
2. 提交信息推荐使用 Conventional Commits：`feat(...)`、`fix(...)`、`perf(...)`、`docs(...)`、`refactor(...)`。
3. 发起 PR 前请确认以下本地校验全部通过：
   - `pnpm typecheck && pnpm test && pnpm build`
   - 若涉及 Android 原生代码：`./gradlew :app:testDebugUnitTest`
   - 若涉及桌面端 Rust 代码：`cargo test --manifest-path src-tauri/Cargo.toml`
4. 在 PR 描述中简要说明**问题背景、改造思路与验证方式**（涉及 UI 改动请附浅色 + 深色模式截图）。

---

## 社区沟通与反馈 / Issues & Discussions

- **明确 Bug**：请前往 [Issues](https://github.com/HaydenXue/puretone/issues) 按模板填写设备型号、系统版本、应用版本号与复现步骤。
- **新想法、路线讨论与桌面/手机晒图**：欢迎前往 [Discussions](https://github.com/HaydenXue/puretone/discussions) 与大家交流！

## 开源协议 / License

本项目基于 **GPL-3.0-only** 协议开源。提交贡献即表示你同意将代码以同一协议授权给本项目。
