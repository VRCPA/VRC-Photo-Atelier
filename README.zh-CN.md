<div align="center">

# VRC Photo Atelier

**采用线性光管线、在本机运行 AI 蒙版的 Windows 桌面修图软件**

[English](README.md) · [日本語](README.ja.md) · 简体中文

[下载](https://github.com/sukiromu52/VRC-Photo-Atelier/releases) · [功能](#功能) · [从源码构建](#从源码构建) · [快捷键](#快捷键)

</div>

VRC Photo Atelier（VRCPA）是一款非破坏性修图软件，分为图库和修改照片两个模块：在图库里浏览、评分和筛选照片，在修改照片模块里调整，修改内容保存在原图旁边的附属文件里，原图不会被修改或覆盖。所有图像处理都在 GPU 上以 32 位浮点运行，AI 模型也全部在本机运行，照片不会被上传。

## 功能

**调整**
- **基本**：白平衡（带吸管）、曝光度、对比度、高光、阴影、白色色阶、黑色色阶、纹理、清晰度、去朦胧、鲜艳度、饱和度，以及自动调整
- **色调曲线**：参数曲线，以及 RGB、红、绿、蓝的点曲线
- **混色器**：八个颜色的色相、饱和度、明亮度
- **颜色分级**：阴影、中间调、高光、全局色轮，以及混合与平衡
- **细节**：锐化（数量、半径、细节、蒙版），明亮度与颜色降噪
- **效果与镜头校正**：裁剪后暗角、颗粒、扭曲度、暗角校正、横向色差
- **裁剪与几何**：比例预设、自由裁剪、拉直（在画面上拖动或用滑块）、90° 旋转与翻转

**AI（本机运行）**
- **蒙版**：一键选择主体、天空、背景；人物部件（面部与身体皮肤、头发、眉毛、眼白、虹膜、嘴唇、牙齿、衣服）；风景元素（天空、植被、水体、山地、建筑、地面）
- 手动蒙版：画笔、线性渐变、径向渐变、颜色范围、亮度范围。组件可以添加、减去、交集组合，每个蒙版都可以单独设置色调曲线、混色器和颜色分级
- **AI 人像精修**：基于导向滤波频率分离的磨皮、肤色统一、美白提亮、基于人脸关键点的瘦脸、亮眼、美牙

**工作流**
- **工作目录**：目录里的照片自动出现在图库中，导入的照片会复制到这个目录
- **非破坏性**：修改、历史记录、快照、星级、旗标和颜色标签保存在照片旁的 `.vrcpa` 文件里，下次打开自动载入
- 可调浓度的预设（10 个内置和自定义预设）、快照、历史记录、修改前后对比、剪切警告
- 复制粘贴参数，或同步到所有符合筛选条件的照片
- **导出**：JPEG、PNG、WebP。可以设置导出文件夹、重名处理、文件命名、调整大小、水印和导出后操作，默认值保存在设置中
- 按间隔**自动保存**，也可以在切换照片时保存
- **界面**：英语、日语、简体中文；深色、浅色或跟随系统

## 下载

1. 在 [Releases](https://github.com/sukiromu52/VRC-Photo-Atelier/releases) 下载最新的 `VRCPA-Setup-x.y.z.exe`。
2. 运行安装程序。可以选择安装目录，并会创建桌面与开始菜单快捷方式。
3. 启动 **VRC Photo Atelier**，选择语言，然后选择或新建一个工作目录。

安装包内置基础 MediaPipe 模型，无需安装 Node.js。RMBG、SegFormer 和 face-parsing 需在 **设置 → 额外功能** 分别查看许可说明、确认并下载，校验通过后自动启用。未下载的功能在界面和 MCP 中均不可用；已安装模型可离线运行。许可不明确会如实标注，用户确认不等于获得授权。通过 MCP 发给 AI 的照片默认只模糊手动标记的区域。**设置 → AI / MCP → 隐私遮挡** 中的「默认手动」控制默认方式，轻量、标准或严格用于选择了「自动」的照片。右键打开「AI 可见范围」即可为单张照片设置方式。

> 安装包没有数字签名，Windows SmartScreen 可能提示"Windows 已保护你的电脑"。点 **更多信息 → 仍要运行** 即可。

**运行环境**
- Windows 10 / 11（64 位）
- 支持 WebGL 2 和浮点渲染目标（`EXT_color_buffer_float`）的显卡，近几年的显卡基本都支持
- 对大尺寸照片使用 AI 蒙版时，建议 8 GB 以上内存

**支持的文件**：JPEG、PNG、WebP、AVIF、BMP、GIF。相机 RAW 文件（ARW、CR2、CR3、NEF、DNG、ORF、RW2、PEF、RAF、SRW）会编辑文件内嵌的全尺寸 JPEG 预览，不对传感器原始数据做去马赛克。

## 从源码构建

需要 Windows 10 / 11 和 **Node.js 18+**（推荐 22 LTS）。

```bash
npm install          # 安装依赖
npm run fetch-assets # 下载 AI 模型并复制 wasm 运行时（约 277 MB，只需一次）
npm run app          # 构建并运行桌面版
```

也可以直接双击 `一键启动.bat`，它会依次检查依赖、下载资源、构建并启动。

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 网页调试版 http://localhost:5173，用于界面开发。工作目录、保存和导出到文件夹仅桌面版可用 |
| `npm run app` | 构建后以 Electron 运行 |
| `npm run pack` | 只打包不生成安装程序：`release/win-unpacked/VRCPA.exe` |
| `npm run dist` | 生成 NSIS 安装包：`release/VRCPA-Setup-x.y.z.exe` |
| `npm run check-assets` | 只校验不下载，缺文件时退出码为 1 |
| `npm run sandbox` | 用独立配置目录启动桌面版，验证首次启动等“干净环境”流程 |
| `npm run sandbox:fresh` | 清空沙盒配置后启动，每次都从首次启动向导开始 |

### 沙盒环境

测试首次启动、语言选择、可选模型下载与移除这类只在全新安装时出现的流程时，用沙盒启动：它把 `VRCPA_USER_DATA` 指向 `tmp/env/<名字>` 作为独立配置目录，日常使用的 `%APPDATA%\VRC Photo Atelier` 完全不受影响。

```bash
npm run sandbox                                # 新建或复用沙盒，构建后启动
npm run sandbox:fresh                          # 重置为“首次启动”后再启动
node scripts/sandbox.mjs --fresh --keep-models # 重置但保留已下载的可选模型
node scripts/sandbox.mjs --list                # 查看所有沙盒及其状态
node scripts/sandbox.mjs --clean               # 删除沙盒
```

也可以双击 `沙盒启动.bat`。默认先执行 `npm run build` 再以 `electron .` 启动，与真实启动流程一致；`--no-build` 复用现有 `dist/`，`--dev` 连接 Vite 热更新（此时 `/models/` 由 Vite 提供，可选模型下载后无法真正加载）。

### AI 资源

`public/models/`、`public/ort/`、`public/mediapipe/` 不在仓库里：

- wasm 运行时与 `node_modules` 中的文件逐字节相同。

`npm run fetch-assets` 会依据 `scripts/assets.manifest.json` 重建这些目录：wasm 从 `node_modules` 复制，模型从固定 commit 的 URL 下载并校验 SHA-256。运行 `node scripts/fetch-assets.mjs --force` 可全部重新下载。

| 文件 | 用途 | 来源 |
| --- | --- | --- |
| `rmbg-1.4-fp32.onnx` | 主体与背景 | [briaai/RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) |
| `face-parsing-quant.onnx` | 人脸部件（19 类） | [jonathandinu/face-parsing](https://huggingface.co/jonathandinu/face-parsing) |
| `segformer-b0-ade-quant.onnx` | 天空与风景（ADE20K） | [Xenova/segformer-b0-finetuned-ade-512-512](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512) |
| `selfie_multiclass_256x256.tflite` | 人物、头发、皮肤、衣服 | MediaPipe 官方模型仓库 |
| `face_landmarker.task` | 人脸关键点（虹膜、瘦脸） | MediaPipe 官方模型仓库 |

升级 `onnxruntime-web` 或 `@mediapipe/tasks-vision` 后，脚本会提示清单里哪些 SHA-256 已过期，按提示更新 `scripts/assets.manifest.json` 即可。

## 图层叠加

打开照片后，在右侧工具栏选择 **图层**：

- **导入 PNG**：添加透明图片；素材随 `.vrcpa` 保存，在当前编辑、撤销历史和快照间去重。
- **文字 / 对话框 / 爆炸框 / 惊讶标 / 愤怒标 / 边框**：点击添加；列表越靠上，图层越靠前。
- 边框分为日系写真（可爱涂鸦、贴纸手帐、樱花散步）和夜景舞台（霓虹夜游、赛博 HUD、舞台聚光），均为原创程序绘制，随项目许可证发布，不依赖网络素材。选择边框图层后可在缩略图中切换，描边和填充颜色可调。
- 在画布中拖动图层，拖右下角等比例缩放；拖右上角圆形手柄旋转，按住 Shift 按 15° 吸附；面板可调整宽高、旋转、透明度、颜色。方向键微调，Shift + 方向键加大步长；空格仍可平移画布。
- 文字支持字号、粗体、对齐、框内换行和从右向左的竖排；超出框的内容隐藏，可扩大框或减小字号。
- 点击 **读取系统字体** 后搜索、选择已安装字体。字体名称会保存，字体文件不嵌入；换电脑需安装同名字体。网页版需要浏览器支持并允许本地字体访问。
- **置于蒙版下方**：指定蒙版区域的照片遮住图层，可实现主体穿出边框的效果；羽化、反相及组合蒙版均生效。蒙版关闭或删除后停止遮挡。
- 支持显示/隐藏、锁定、复制、排序、撤销/重做、常规导出与 X 分图。应用调色预设会保留图层。

位置和尺寸相对最终裁剪画面保存，建议先裁剪再排版。每张照片最多 64 个图层，单张 PNG 上限为 20 MB / 6400 万像素。

## 快捷键

| 操作 | 按键 | 操作 | 按键 |
| --- | --- | --- | --- |
| 图库 / 修改照片 | `G` / `D` | 裁剪工具 | `R` |
| 保存照片 / 保存全部 | `Ctrl+S` / `Ctrl+Shift+S` | 蒙版工具 | `M` |
| 导入 | `Ctrl+Shift+I` | 蒙版叠加 | `O` |
| 导出 | `Ctrl+Shift+E` | 白平衡选择器 | `W` |
| 设置 | `Ctrl+,` | 画笔大小 | `[` / `]` |
| 撤销 / 重做 | `Ctrl+Z` / `Ctrl+Y` | 查看原片（按住） | `\` |
| 复制 / 粘贴参数 | `Ctrl+Shift+C` / `Ctrl+Shift+V` | 修改前后对比 | `Y` |
| 放大 / 缩小 / 适合窗口 | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | 剪切警告 | `J` |
| 切换 1:1 | `Z` | 星级 | `0`–`5` |
| 抓手平移（按住） | `Space` | 留用 / 排除 / 取消旗标 | `P` / `X` / `U` |

## 实现方式

- **引擎**：WebGL 2，使用 RGBA16F/32F 渲染目标。调整在线性光下进行，清晰度、去朦胧、磨皮等保边处理使用导向滤波。预览只渲染视口内可见的部分，导出则分块渲染完整分辨率。
- **AI**：ONNX Runtime Web（Worker 中的多线程 WASM）与 MediaPipe Tasks Vision。Electron 窗口开启了跨源隔离，以便使用 WASM 多线程。
- **桌面端**：Electron，开启上下文隔离和渲染进程沙箱。页面只能通过一个精简的 preload API 访问文件系统，访问范围限于当前工作目录和你选择的导出文件夹。
- **界面**：React 19、[HeroUI v3](https://github.com/heroui-inc/heroui)、Tailwind CSS v4

```
electron/          主进程、preload API、原生对话框文本
src/engine/        WebGL 管线、着色器、几何变换、图像载入
src/ai/            分割模型与 ONNX Worker
src/components/    面板、对话框、通用界面组件
src/i18n/          en / ja / zh 词典
src/settings/      软件设置（语言、外观、保存、默认导出）
scripts/           资源清单与下载脚本
```

## 常见问题

**下载模型时报证书错误或 `fetch failed`**
本机装有 HTTPS 拦截（企业代理、杀毒软件）时，Node 会拒绝其证书。脚本会自动改用系统 `curl`；若仍失败，可将 `NODE_EXTRA_CA_CERTS` 设为系统根证书，或在 Node 22.15+ 上运行：

```bash
set NODE_OPTIONS=--use-system-ca
npm run fetch-assets
```

**打包后打开是白屏，或 AI 功能不可用**
多半是 `public/models` 缺失。运行 `npm run fetch-assets` 后重新 `npm run pack`。

**`git status` 里看不到 `public/models`**
这是预期的，见上面的 [AI 资源](#ai-资源)。

## 许可证

VRC Photo Atelier 的源代码采用 [GNU 通用公共许可证 v3.0 或更高版本](LICENSE)。

AI 模型是独立的作品，各自遵循自己的许可证。**其中几个模型只允许非商业使用**，本项目代码的 GPL 不会让你获得商用这些模型的权利：

| 模型 | 用途 | 许可证 |
|---|---|---|
| [BRIA RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) | 主体 / 背景 | 仅限非商业 |
| [NVIDIA SegFormer-B0 (ADE20K)](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) | 天空 / 风景 | 仅限非商业（研究或评估） |
| [face-parsing](https://huggingface.co/jonathandinu/face-parsing) | 面部部件 | 独立许可不明确，需确认使用授权 |
| MediaPipe Face Landmarker、Selfie Multiclass | 人脸关键点、人物部件 | Apache-2.0 |

如果把本项目 fork 后用于商业用途，请替换这些模型，或向各自的权利人取得商业授权。完整条款和打包库的许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 和 [`licenses/`](licenses)。安装包也会把它们以 `THIRD_PARTY_NOTICES.txt` 放在软件目录里。

VRChat 是 VRChat Inc. 的商标，X 是 X Corp. 的商标。VRC Photo Atelier 是独立的个人项目，与这些公司没有关联，也未获得它们的认可。


## 个人卡片

顶部「个人卡片」打开独立编辑窗口，可切换 VRChat 深色与 X 浅色个人主页模板。显示名称、用户名、简介、状态、身份、链接、统计与备注均可自定义。

点击 Banner 或头像，从当前图库选择原片或上传本地 PNG / JPEG / WebP；拖动并缩放完成裁剪，Banner 固定 3:1，头像以 1:1 裁剪、圆形展示。草稿（含裁剪后的图片）自动保存在本机，不更改图库原片。两套模板共享资料和图片。

点击「导出 PNG」保存宽 1500 像素的卡片，高度随文字内容自动调整。模板由代码绘制，无外部图片素材。草稿属于本机应用数据，不包含在照片的 `.vrcpa` 文件中。

开发验证：启动端口 5174 的 Vite 后运行 `electron scripts/test-personal-card.cjs`，检查裁剪边界、模板渲染、长文本与草稿恢复。`scripts/preview-personal-card.html` 提供独立界面预览。

### 蒙版独立虚化

选中蒙版后，在「景深虚化」中调整「虚化强度」和「虚化羽化」。虚化作用于该蒙版选区，遵循蒙版强度、反相及启用状态；羽化只柔化虚化边缘，不改变调色的蒙版范围。可与全局背景虚化同时使用，参数随照片设置、历史和快照保存。

开发验证：Vite 运行于 5174 时执行 `electron scripts/test-mask-blur.cjs`。
