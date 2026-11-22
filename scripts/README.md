# scripts

## 常用命令

| 命令 | 作用 |
|---|---|
| `npm test` | 运行 Node 测试。CI 跳过需要 Windows 打包产物的 `pack-indexer`。 |
| `npm run test:desktop` | 在本地有图形会话的环境运行 Electron 测试。入口会按需启动 Vite 和构建 `dist`。 |
| `npm test -- <名字>` / `npm run test:desktop -- <名字>` | 运行指定套件。名字去掉 `test-` 前缀及 `.cjs` 后缀，可指定多个。 |
| `npm run fetch-assets` | 同步资产清单中的必需模型和 WASM。 |
| `npm run sandbox` / `npm run sandbox:fresh` | 用独立配置启动桌面版。后者先重置所选沙盒。用 `node scripts/sandbox.mjs --fresh --profile=名字` 重置并启动指定沙盒。 |

## 测试

### Node 单元测试

| 名字 | 覆盖内容 |
|---|---|
| `develop-pure` | 对照原裁剪、拉直和蒙版拖拽实现，同时验证历史快照、分支与画布编码。 |
| `discovery` | 10,000 张照片和 500 份侧车的轻量扫描，检查流式批次及发现阶段零文件内容读取。 |
| `guide-catalog` | 手册分类、条目顺序、锚点和准备动作有效性。 |
| `guide-text` | 三语引导文案、快捷键格式与语言回退顺序。 |
| `indexer-parsers` | PNG 文件头、文本块和 VRChat 元数据摘要解析，包含异常输入。 |
| `indexer-queue` | 索引优先级、任务取消和过期代际过滤。 |
| `indexer-read` | 单图打开与关闭、分段读取预算、截断与错误处理。 |
| `ipc-channels` | preload 与主进程的 invoke、send、listener 和事件通道匹配。 |
| `lut-codec` | CUBE 解析、采样、文本写出和 Unity 条带坐标。 |
| `lut-store` | LUT 文件导入与持久化、IPC、预设 JSON 和侧车移植。 |
| `mcp-tool-settings` | 工具分类、HTTP 权限即时生效、设置迁移及排队调用复查。 |
| `meta-cache-unit` | 元数据缓存和侧车签名校验，包含并发及文件读取次数检查。 |
| `meta-patches` | 10,000 张照片上合并 500 个补丁，检查版本、引用复用和脏数据保护。 |
| `optional-models` | 下载授权、校验、安装持久化、失败重试和并发。 |
| `pack-indexer` | 启动打包版，验证 ASAR 内索引进程能完成 10,000 张照片的元数据处理。需要 `release/win-unpacked/VRCPA.exe` 和 `tmp/test-library`。 |
| `photo-store` | 同步读取、更新顺序、空操作、订阅取消和 transition 标记。 |
| `shortcuts` | 键盘组合、当前界面上下文和默认按键行为的映射。 |
| `sidecar-summary` | 侧车摘要与完整存取的一致性、异常输入与并发去重。 |
| `thumbnail-scheduler` | 缩略图请求优先级、取消、生命周期与队列行为。 |
| `ts-loader` | 纯 TypeScript 测试共用的 CommonJS 转译钩子。入口也单独检查它能否加载。 |
| `vrc-import` | VRChat 自动导入的授权、路径冲突、周期扫描和异常恢复。 |
| `workspace-scan` | 流式扫描、并发上限、中断重启和 IPC 发送方隔离。 |

### Electron 测试

| 名字 | 覆盖内容 | 需要 |
|---|---|---|
| `comic` | 漫画几何与导出检查，再通过 `test-modules.ts` 验证真实工作台的模块和编辑交互。 | Electron |
| `comic-features` | 漫画模板、文本、对话框和编辑交互，共用断言见 `comic-feature-checks.ts`。 | Electron |
| `comic-inspector` | 漫画检查器交互与本地字体权限。 | Electron |
| `comic-layout` | 布局编辑的鼠标、键盘与面板几何。 | Electron |
| `comic-mcp` | 从 HTTP MCP 到真实漫画编辑器，验证草稿持久化及 PNG 导出。 | Electron |
| `comic-picker` | 漫画照片挑选器的指针、键盘和弹层交互。 | Electron |
| `engine-golden` | 将 WebGL 渲染、蒙版和裁剪等输出的像素指纹与基线对照。 | Electron，基准录制于 ANGLE D3D11 / RTX 4080 SUPER |
| `hydration-desktop` | 使用真实桥接层验证照片侧车的延迟水合和读取次数。 | Electron，`dist` |
| `indexer` | 索引进程的排序、崩溃恢复、重试上限及缓存命中。 | Electron |
| `large-library` | 大图库渲染、滚动、选片和虚拟列表。 | Electron，Vite 5174 |
| `library-scheduling` | 可见区域缩略图的调度、滚动取消和挂载范围。 | Electron |
| `lut-engine` | 对照 LUT 引擎渲染像素，覆盖强度、插值、缩放与导出。 | Electron，脚本自行占用 5174，默认读取 `tmp/lut-engine-baseline.json` |
| `mask-blur` | 对照局部蒙版模糊的渲染结果。 | Electron，Vite 5174 |
| `mcp-lut` | LUT 经 MCP、导入和预览的连通性，脚本也提供独立 Node 工具断言。 | Electron |
| `mcp-settings-ui` | 设置界面中的 MCP 权限开关、状态和持久化。 | Electron |
| `meta-cache` | 缓存冷启动、复用、增量更新和持久化。 | Electron |
| `meta-cache-desktop` | 使用真实桥接层验证缓存重启、图库状态和退出刷新。 | Electron，`dist`，先运行 `meta-cache` 生成夹具 |
| `meta-gallery` | 元数据补丁进入图库后的滚动锚点、筛选和更新耗时。 | Electron |
| `overlays` | 叠加图层渲染与导出检查。 | Electron，Vite 5174 |
| `personal-card` | 个人卡片模板、头像和横幅裁剪、PNG、透明度及草稿往返。 | Electron，Vite 5174 |
| `thumbnails` | 原生缩略图解码与冷、热缓存性能。 | Electron，测试图库 |
| `workspace-desktop` | 打包前端、真实 preload 与 IPC 的目录扫描、元数据、缩略图和重开工作区。 | Electron，`dist` |
| `workspace-loading` | 工作区加载与错误状态、进度和暂停恢复交互。 | Electron |

### 独立验证入口

| 文件 | 作用 |
|---|---|
| `test-workspace-discovery.html` / `.ts` | 在 Vite 里检查轻量发现项、旧版侧车恢复以及未水合照片的写入保护。 |
| `verify-vrc-real.cjs` / `.html` | 通过 Electron 对比实际 VRChat 或 VRCX PNG 在索引端和前端的元数据解析结果。 |

## 工具脚本

| 文件 | 作用 |
|---|---|
| `run-tests.mjs` | 选择并按顺序运行 Node 或 Electron 套件，管理所需构建、Vite 和超时。 |
| `fetch-assets.mjs`、`assets.manifest.json` | 配合资产清单复制或下载必需资源，校验哈希和文件大小。 |
| `check-bundled-assets.mjs` | 检查构建产物是否包含必需资源并排除可选模型。 |
| `check-release-version.mjs` | 核对包、锁文件及可选发布标签的版本。 |
| `create-release-draft.ps1` | 校验 Windows 与 macOS 安装包，生成校验和并创建 GitHub 发布草稿。 |
| `licenses-plugin.ts` | 为 Vite 构建产物生成第三方许可证说明。 |
| `gen-test-library.mjs` | 生成测试图库和清单。 |
| `gen-test-luts.mjs` | 生成 LUT 验收用的 CUBE 夹具。 |
| `bench-library.cjs` | 记录图库启动、元数据进度和交互性能。 |
| `bench-thumb-disk.cjs` | 测量大图库当前屏缩略图的磁盘缓存。 |
| `sandbox.mjs` | 管理隔离的桌面配置目录，支持首次启动、种入模型和 Vite 开发模式。 |

## 预览页 / 截图页

| 文件 | 作用 |
|---|---|
| `preview-layers.html` / `.tsx` | 在 Vite 中预览叠加图层面板。 |
| `preview-personal-card.html` / `.tsx` | 在 Vite 中预览个人卡片编辑器。 |
| `capture-todo-19.cjs` / `.html` / `.tsx` | 生成图库加载状态的验收截图。 |
| `capture-todo-19-10k.cjs` | 截取万张照片图库首屏的占位及缩略图状态。 |
