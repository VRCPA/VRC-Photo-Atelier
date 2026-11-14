# Rom Photo Studio (RPS)

线性光工作流 / 导向滤波 / AI 蒙版的桌面修图工作台。Windows 版基于 Electron，核心算法与界面用 React + TypeScript 编写，AI 推理走 ONNX Runtime Web（WASM 多线程）与 MediaPipe。

## 直接使用（推荐）

1. 打开本仓库的 **Releases** 页面，下载最新的 `RPS-Setup-x.y.z.exe`
2. 双击安装（可选安装目录，会创建桌面与开始菜单快捷方式）
3. 启动 **Rom Photo Studio**

> 安装包没有数字签名，Windows SmartScreen 首次可能提示"已保护你的电脑"。点 **更多信息 → 仍要运行** 即可。

安装包已内置全部 AI 模型，不需要联网，也不需要安装 Node.js。

## 从源码运行

需要 **Node.js 18+**（推荐 22 LTS）与 Windows 10/11。

最省事的方式：双击 **`一键启动.bat`**。它会依次检查依赖、下载 AI 资源、打包并启动。

手动执行等价于：

```bash
npm install          # 安装依赖
npm run fetch-assets # 下载 AI 模型与 wasm（约 277 MB，只需一次）
npm run dev          # 网页调试版，打开 http://localhost:5173
npm run app          # 构建后以 Electron 桌面版运行
npm run pack         # 只打包不生成安装程序 → release/win-unpacked/RPS.exe
npm run dist         # 生成 NSIS 安装包 → release/RPS-Setup-x.y.z.exe
```

初始工作目录的功能（打开文件夹、保存、导出）仅在桌面版可用，网页调试版不提供。

## AI 资源说明

`public/models/`、`public/ort/`、`public/mediapipe/` **不在仓库里**：

- `public/models/` 约 277 MB，其中 `rmbg-1.4-fp32.onnx` 单文件 168 MB，超过 GitHub 单文件 100 MB 的硬限制；
- `public/ort/`、`public/mediapipe/` 的 wasm 与 `node_modules` 中的文件逐字节相同，没必要重复存储。

这些文件由 `npm run fetch-assets` 依据 `scripts/assets.manifest.json` 重建：wasm 从 `node_modules` 复制，模型按固定版本 URL 下载并校验 sha256。

| 文件 | 用途 | 来源 |
| --- | --- | --- |
| `rmbg-1.4-fp32.onnx` | 主体抠图 | [briaai/RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) |
| `face-parsing-quant.onnx` | 人脸解析（19 类） | [jonathandinu/face-parsing](https://huggingface.co/jonathandinu/face-parsing) |
| `segformer-b0-ade-quant.onnx` | 场景分割（ADE20K） | [Xenova/segformer-b0-finetuned-ade-512-512](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512) |
| `selfie_multiclass_256x256.tflite` | 人物多类分割 | MediaPipe 官方模型仓 |
| `face_landmarker.task` | 人脸关键点 | MediaPipe 官方模型仓 |
| 4 个 `*.json` | 模型配置 / 前处理参数 | 与对应模型同仓库 |

其他命令：

```bash
npm run check-assets   # 只校验不下载，缺文件时退出码为 1（可用于 CI）
node scripts/fetch-assets.mjs --force   # 忽略已有文件，全部重新下载
```

升级 `onnxruntime-web` / `@mediapipe/tasks-vision` 后，wasm 会按 `node_modules` 内现有文件复制，脚本会提示清单里的 sha256 已过期，按提示更新 `scripts/assets.manifest.json` 即可。

### 第三方模型许可

RMBG-1.4 为非商业许可，SegFormer / face-parsing 权重各自遵循其仓库声明的许可，MediaPipe 模型为 Apache-2.0。若要将本项目用于商业用途或商业分发，请先逐一确认这些模型的许可条款。

## 常见问题

**下载模型时报证书错误 / `fetch failed`**
本机装有 HTTPS 拦截（企业代理、杀毒软件）时 Node 会拒绝证书。脚本会自动改用系统 `curl`；若仍失败，用管理员确认的系统根证书并设置 `NODE_EXTRA_CA_CERTS`，或在 Node 22.15+ 上运行：

```bash
set NODE_OPTIONS=--use-system-ca
npm run fetch-assets
```

**打包后打开是白屏 / AI 功能不可用**
多半是 `public/models` 缺失。运行 `npm run fetch-assets` 后重新 `npm run pack`。

**`git status` 里看不到 `public/models`**
这是预期的，见上面的资源说明。

## 目录结构

```
electron/         Electron 主进程（app:// 与 rps:// 协议、文件访问、IPC）
src/              渲染进程：React 界面与图像算法
src/ai/           ONNX Runtime / MediaPipe 推理与模型路径常量
public/           静态资源；models、ort、mediapipe 由 fetch-assets 生成
scripts/          资源清单与下载脚本
build/            electron-builder 图标资源（需提交）
```

## 发布新版本

```bash
npm version patch      # 或 minor / major，会更新 package.json 中的版本号
npm run dist           # 生成 release/RPS-Setup-x.y.z.exe
gh release create v1.1.0 release/RPS-Setup-1.1.0.exe --title "v1.1.0" --notes "更新说明"
```

发布前建议先跑 `npm run check-assets`，确认资源完整。
