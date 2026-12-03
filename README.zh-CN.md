<div align="center">

# <img src="./build/icon.png" width="64" height="64" alt="VRC Photo Atelier"> VRC Photo Atelier

[![GitHub release](https://img.shields.io/github/release/VRCPA/VRC-Photo-Atelier.svg)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/VRCPA/VRC-Photo-Atelier/total?color=6451f1)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/VRCPA/VRC-Photo-Atelier/ci.yml?branch=master&label=CI)](https://github.com/VRCPA/VRC-Photo-Atelier/actions/workflows/ci.yml)
[![License: GPL-3.0](https://img.shields.io/github/license/VRCPA/VRC-Photo-Atelier?color=blue)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS-lightgrey)](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)
[![Discord](https://img.shields.io/badge/discord-join-7289DA?logo=discord&logoColor=white)](https://discord.gg/zJNsnX5q7Q)

| [English](./README.md) | [日本語](./README.ja.md) | **简体中文** |

VRC Photo Atelier（VRCPA）是为 VRChat 摄影玩家打造的开源桌面修图与创作工作台。它在本地完成线性光调色、AI 蒙版精修与照片管理，并深度结合 VRChat 相册元数据、LUT 导出（UNITY支持）、漫画排版以及兼容 VirtualLens2 实时相机推流等功能。全流程支持MCP接入，但需要您确认使用说明。

开发此软件的目的是为了方便 VRChat 玩家编辑自己的照片，减轻工作流。实现 软件/游戏操控相机 -> 自动导入照片 -> 快速编辑 -> 导出并分享到社交平台。

<a href="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/VRCPA/VRC-Photo-Atelier/badge" alt="VRC Photo Atelier MCP server" />
</a>



# 开始使用

可以从[这里](https://github.com/VRCPA/VRC-Photo-Atelier/releases/latest)下载最新的安装程序：

- **Windows**：下载并运行 `VRCPA-Setup-<版本>.exe`
- **macOS**：根据芯片下载 `VRCPA-<版本>-mac-arm64.dmg`（Apple Silicon）或 `VRCPA-<版本>-mac-x64.dmg`（Intel）

首次启动后，可在程序内的 `设置 -> 额外功能` 按需下载可选的本地 AI 模型（主体/背景分割、天空/风景分割、精细面部解析等），也可以在 `设置 -> 关于` 检查新版本。



# 功能

<div align="left">

- 本地修图功能
  - 基于 WebGL 线性光渲染管线，提供色温色调、曝光、高光/阴影、白/黑色阶、纹理/清晰度/去朦胧、自然饱和度、参数与点色调曲线、8 通道 HSL 混色器、三向色彩分级以及一键自动色调。以及支持本地 AI 蒙版与局部精修。以及更多精细化图片色彩编辑。
  - 所有编辑参数均保存在原图同目录的 `.vrcpa` 伴生文件中，绝不修改原始截图，随时可以无损回退、分屏对比或跨设备迁移。
- VRChat 自动相册整理功能
  - 自动定位 VRChat 默认或自定义截图目录，支持定时自动同步与手动导入，配合本地索引高速浏览、筛选和星标管理游戏照片。
  - 本地自动解析 VRChat 本体 XMP 元数据以及 **VRCX** 写入的世界名称、World ID、拍摄者、同框玩家列表和拍摄时间。
  - 注意！此功能需要VRChat中开启照片的metadata功能，或是安装[VRCX](https://github.com/vrcx-team/VRCX)以获得更详细的数据！
- 预设管理、`.cube` LUT 导入与 Unity / OBS 导出
  - 支持导入/管理 `.json` 预设与 1D/3D `.cube` LUT，并可自由调节预设浓度；`.vrcpa` 文件会自动嵌入所引用的 LUT 数据。
  - 支持将你的调色一键导出为通用 `.cube` LUT（可直接用于 OBS 等软件），或导出为 **Unity 2D 查找贴图（PNG）** 用于 VRChat 世界（Built-in + Post Processing Stack v2 LDR）。详见 [LUT 导入与导出指南](./docs/lut.md)。这意味着你可以在 VRCPA 中调好想要的颜色，再快速应用到 VRChat 的世界中！
- 相机推流与 VirtualLens2 远程操控（仅支持Windows，可选开启）
  - 在 `设置 -> 额外功能 -> VirtualLens2 模式` 开启后，通过标准 OSC / OSCQuery 与 Spout 共享纹理在桌面端实时接收游戏相机画面并叠加 WebGL 实时调色预览。
  - 支持六轴机位操控、世界锁定、点击画面对焦、9 个机位书签、构图辅助线（三分法/黄金分割/黄金螺旋等）/ 水平仪 / 峰值对焦，以及可视化关键帧与贝塞尔速度曲线运镜播放器。
  - 触发快门后自动追踪成片导入图库并保留拍摄时的调色，可选拍后直接进入修图。
  - 详见 [相机推流指南](./docs/livecam.md) 与配套 Unity 插件 [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity)。
- 纪念边框、个人名片与分格漫画
  - **纪念边框**：内置多种排版风格，可一键自动填入 VRChat 世界与时间信息并支持批量导出使用！
  - **个人名片**：内置 VRChat 个人名片制作器，支持自由裁切横幅与头像并导出高清名片图。
  - **分格漫画**：提供四格及多格漫画模板，支持自由拆分/合并/倾斜分镜、多种对话框气泡与拟声词音效字、竖排排版，一键导出高清 PNG。
- 多样化导出（X 多图分割 / 对比图 / 修图过程视频）
  - 支持单张与批量自定义导出，内置针对 X（Twitter）优化的画质预设与多图横向无缝分割裁剪。
  - 一键生成修图前后对比图（支持直接复制到剪贴板），也可将整套调色历史渲染为修图过程延时视频（MP4）。
-  内置 MCP 服务，支持 AI 助手协同创作
  - 在 `设置 -> AI 访问` 中按需开启本地 MCP 接口（HTTP / stdio），让外部 AI 客户端协助修图调色、创建蒙版、制作漫画，或在二次确认授权后操控相机推流；每个工具均可独立开关，画面预览强制支持隐私遮挡。

## 一些其他的东西

- 想了解如何把调色导出给 Unity 世界或 OBS 使用？请查看 [LUT 导入与导出指南](./docs/lut.md)

- 想配置 VirtualLens2 相机推流与运镜控制？请安装 [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity)

- 想从源码构建或参与开发？克隆仓库后使用 Node.js 22+ 执行：
  ```bash
  npm install
  npm run app      # 启动桌面端
  npm run dist     # 打包 Windows 安装程序
  ```
  
- 有问题反馈、建议或想分享预设与摄影作品？欢迎加入我们的 [Discord 社区](https://discord.gg/zJNsnX5q7Q)

- 本项目基于 [GPL-3.0-or-later](./LICENSE) 协议开源，第三方组件与模型许可声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)

</div>

# 界面截图

<div align="center">

<h3>图库与元数据浏览</h3>

- 根据世界分类

![readme_1](build/readme_1.png)

- 根据好友分类

![readme_2](build/readme_2.jpg)

<h3>修改照片</h3>

![readme_3](build/readme_3.png)

<h4>蒙版与局部精修</h4>

![readme_4](build/readme_4.png)


<h3>相机推流（VirtualLens2 模式）</h3>

![readme_5](build/readme_5.png)

<h3>更多功能</h3>

<h4>分格漫画</h4>

![readme_6](build/readme_6.png)

<h4>纪念边框</h4>

![readme_7](build/readme_7.png)

<h4>个人名片</h4>

![readme_9](build/readme_9.png)

<h3>导出与 LUT</h3>

![readme_8](build/readme_8.jpg)






## VRC Photo Atelier 有没有违反 VRChat 的服务条款？

**简而言之：没有违反。**

VRC Photo Atelier 是一个完全独立的外部桌面修图与摄影辅助工具。

它不会以任何方式修改、注入或篡改 VRChat 游戏客户端，不是 Mod，也不是作弊工具。图库与元数据功能仅读写你电脑本地的截图文件；可选的相机推流功能仅通过 VRChat 官方支持的 **OSC / OSCQuery** 协议以及标准的 **Spout** 纹理流进行通信，完全在 VRChat 服务条款允许的范围内工作。

## 实测运行环境

| 项目 | 环境 / 版本 |
| --- | --- |
| OS | Windows 11（macOS 无法使用 Spout，因此不支持推流画面传输） |
| 内存 | 16GB |
| 显卡 | GeForce RTX 4080 SUPER |
| VRChat SDK - Avatars/Base | 3.10.6 |
| Modular Avatar | 1.19.0 |
| VirtualLens2 | v2.12.4 |

无法保证在其他环境下的正常运行，但如果遇到任何问题，欢迎随时反馈给我们。

---

本仓库由 [sukiromu52](https://github.com/sukiromu52) 创建。VRC Photo Atelier 未获得 VRChat 的认可，也不代表 VRChat 或任何正式参与制作或管理 VRChat 的个人/组织的观点或立场。VRChat 及所有相关内容均为 VRChat Inc. 的商标或注册商标。VRChat © VRChat Inc.
