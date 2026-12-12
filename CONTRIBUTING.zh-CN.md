| [English](./CONTRIBUTING.md) | [日本語](./CONTRIBUTING.ja.md) | **简体中文** |

# 参与贡献 VRC Photo Atelier

感谢你对 **VRC Photo Atelier（VRCPA）** 的兴趣！无论是反馈 Bug、提出建议、完善翻译、补充文档，还是提交代码修复与新功能，都非常欢迎你的参与。

在开始之前，请先花两分钟阅读下面的基本约定，这能帮你节省时间。

---

## 你可以通过这些方式参与

- **反馈问题与建议**：前往 [GitHub Issues](https://github.com/VRCPA/VRC-Photo-Atelier/issues) 或加入 [Discord 社区](https://discord.gg/zJNsnX5q7Q)。提交前请先搜索是否已有类似讨论。
  - **Bug 反馈**请尽量附带：操作系统与版本（Windows / macOS 及芯片架构）、VRCPA 版本、复现步骤、预期行为与实际结果，以及相关截图或报错信息。
  - **较大改动或新功能**：建议先开 Issue 或在 Discord 讨论方案，确认方向一致后再动手写代码，避免白费精力。
- **翻译与本地化**：软件内的全部多语言文案（界面文本、Electron 原生对话框、内置使用手册）统一存放在 [locales/](./locales/) 目录下的 JSON 文件（`en.json`、`ja.json`、`zh.json`、`zh-Hant.json`）中，并在 [locales/meta.json](./locales/meta.json) 注册元信息；文档位于 `docs/`。非常欢迎母语者润色表达、补全词条或新增语种。
- **代码修复、新功能与测试**：修复 Bug、优化性能、补充单元测试或桌面端测试。

---

## 项目红线（请务必遵守）

1. **严格遵守 VRChat 服务条款（ToS）**
   - 严禁任何修改、注入、Hook 或篡改 VRChat 客户端的代码，也不要引入任何绕过官方限制的功能。
   - 与 VRChat 的交互仅限官方支持的 **OSC / OSCQuery** 协议、标准 **Spout** 纹理共享以及本地截图文件读写。
2. **本地优先与无损编辑**
   - 用户的原始截图文件**绝不可被修改或覆盖**；所有编辑参数必须保存在同目录的 `.vrcpa` 伴生文件中，并保持对旧版 `.vrcpa` 的向后兼容。
   - 严禁未经用户明确同意将照片或隐私信息上传至外部服务器；新增或修改 MCP / AI 工具时，必须保留独立开关、隐私遮挡（Privacy Cover）以及敏感操作（如相机推流控制）的二次确认机制。
3. **开源许可与第三方资源合规**
   - 本项目源码基于 [GPL-3.0-or-later](./LICENSE) 开源。
   - **不要将 AI 模型权重、WASM 运行时二进制文件或无明确授权的图片/字体素材直接提交到仓库。**
   - 如引入新的第三方依赖、模型或素材，必须确认许可证兼容，并同步更新 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) 与 `licenses/`。

---

## 本地开发环境

### 环境要求

- **Node.js 22+**
- 推荐使用 **Windows 10 / 11**（如需调试相机推流 / Spout / VirtualLens2 相关功能，仅支持 Windows）

### 常用命令

```bash
git clone https://github.com/VRCPA/VRC-Photo-Atelier.git
cd VRC-Photo-Atelier

npm install              # 安装依赖
npm run fetch-assets     # 下载基础 AI 模型并复制 WASM 运行时（不会提交到 Git）
npm run app              # 构建并启动 Electron 桌面端
```

其他开发中常用的命令：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 仅启动前端 Vite 开发服务器（`http://localhost:5173`），适合快速调 UI；工作区、保存与导出需在桌面端运行 |
| `npm run sandbox` | 使用独立配置目录（`tmp/env/`）启动桌面端，不污染日常配置 |
| `npm run sandbox:fresh` | 重置沙盒并启动，适合测试首次启动引导与可选模型下载流程 |
| `npm test` | 运行纯 Node 单元测试 |
| `npm run test:desktop` | 运行 Electron 桌面端集成与渲染测试 |
| `npm run dist` | 打包 Windows 安装程序（输出至 `release/`） |

### 目录概览

```text
electron/          Electron 主进程、IPC、相册索引、MCP 服务、LiveCam（OSC/Spout）
src/engine/        WebGL 线性光渲染管线、着色器、几何变换与图像解码
src/ai/            本地 AI 分割模型、ONNX Worker 与可选模型管理
src/components/    界面组件、弹窗与各功能面板
locales/           统一多语言 JSON 资源（含界面文案、Electron 对话框、内置指南）与 meta.json
src/i18n/          前端 i18n 加载器与日期/时间格式化辅助
src/guide/         内置手册的结构、锚点与交互引导定义（文案统一存放在 locales/）
src/settings/      应用设置管理
scripts/           资源清单拉取、自动化测试与构建辅助脚本
docs/              功能说明与开发文档
```

---

## 提交 PR 前的自检清单

请从 `master` 分支切出独立的功能/修复分支，并在发起 Pull Request 前运行与 CI 一致的本地检查：

```bash
node scripts/check-release-version.mjs
npx tsc -b
node scripts/gen-test-luts.mjs
npm test
npx vite build
```

如果改动涉及桌面端交互、WebGL 渲染、LiveCam、遮罩或个人名片/漫画功能，请额外运行对应的桌面测试（如 `npm run test:desktop` 或指定单个测试 `node scripts/run-tests.mjs --desktop <测试名>`）。

另外请确认：
- **一次 PR 只做一件事**：避免将无关的格式化或大范围重构混入功能改动中。
- **同步多语言文案**：新增或修改 UI、Electron 对话框或内置指南文本时，请同步更新 `locales/` 下的全部语言文件（`en.json`、`ja.json`、`zh.json`、`zh-Hant.json`，不确定的语种可在 PR 中注明）。
  - **新增一门新语言的完整清单**：
    1. 复制 `locales/en.json` 为 `locales/<locale>.json`，翻译其中的 `ui`、`electron`、`guide` 三个部分。
    2. 在 `locales/meta.json` 注册语言元信息（`code`、`native`、`english`、`tag`、`shadowbanLanguage`）——Electron 原生对话框（`electron/l10n.cjs`）与 AI Shadowban 提示词语言（`electron/shadowban.cjs`）会自动读取，无需手动修改。
    3. 在 `src/i18n/bundles.ts` 引入新语言 JSON 并将其代码加入 `Locale` 联合类型（`src/i18n/index.ts`、`src/settings/settings.ts` 和 `src/guide/catalog.ts` 都会自动复用）。
    4. 按需补充无法合并进 JSON 的平台与样式配置：`package.json` 中的 `build.electronLanguages`（Electron 打包语言）、`src/styles/theme.css` 与 `src/styles/screens.css`（该语种的字体栈规则），以及可选的字数/月份测试断言（`scripts/test-guide-catalog.cjs`、`scripts/test-i18n.cjs`）。（内置指南的交互与结构仍在 `src/guide/content/*.ts`，新增语言无需改动。）
- **清晰描述改动**：在 PR 说明中写明改了什么、为什么改、如何验证；涉及界面变化请附上截图或录屏。
- **AI 辅助编码说明**：允许使用 AI 工具辅助编写代码，但请确保你已亲自审查并在本地实测通过后再提交。请勿提交未经验证的批量生成代码。

---

## 协议与贡献者署名

- 向本仓库提交 Pull Request 即表示你同意自己的贡献按照本项目的 [GPL-3.0-or-later](./LICENSE) 协议开源发布。
- PR 合并进主分支后，你的 GitHub 账号会在发布构建时通过 [scripts/sync-contributors.mjs](./scripts/sync-contributors.mjs) 自动同步并展示在软件内的 `设置 -> 关于` 贡献者名单中。

---

## 额外声明

参与项目开发需要您同意以下内容

- 为方便没有使用过Github的VRChat玩家下载此软件，允许[sukiromu52](https://github.com/sukiromu52)在个人Booth商品页发布此软件的最新版。发布会以免费形式发布，这其中可能会包含你修改的代码。
