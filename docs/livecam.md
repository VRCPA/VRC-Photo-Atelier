# 相机推流开发指南

Windows 桌面版在「设置 → 额外功能 → VirtualLens2 模式」开启入口。VRChat 内需要启用 OSC，并先手动打开游戏相机。Avatar 的 VirtualLens2 和 VRCPA 插件负责机位接管。插件安装包与 Unity 侧配置说明见 [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity)。

## 数据流

```mermaid
flowchart LR
  View["LiveCamView"] -->|"相机、机位与镜头"| IPC["livecam IPC"]
  IPC --> Session["主进程相机会话"]
  Session -->|"UDP OSC"| VRC["VRChat"]
  VRC -->|"OSCQuery 状态"| Session
  Session -->|"状态推送"| View
  VRC -->|"Spout 共享纹理"| Spout["主进程 Spout"]
  Spout -->|"VideoFrame 或测试帧"| WebGL["实时 WebGL 调色"]
  WebGL --> View
  View -->|"快门与调色快照"| Capture["相册追踪"]
  VRC -->|"成片 PNG"| Album["VRChat 相册"]
  Album --> Capture
  Capture -->|"账本查询或工作区导入"| Library["图库"]
  Library -->|"调色、历史与最近一次快门跳转"| Develop["修改照片"]
```

| 文件 | 职责 |
|---|---|
| `electron/livecam/index.cjs` | 管理进程检测、OSCQuery 轮询和状态推送 |
| `electron/livecam/session.cjs`、`oscquery.cjs` | 定义 OSC 地址、发现和读取参数、执行相机及接管状态机 |
| `electron/livecam/spout.cjs`、`src/livecam/frameSource.ts` | 管理收帧、帧释放与单帧背压。模拟帧走 MessagePort |
| `src/livecam/useLiveEngine.ts`、`caps.ts` | 实时渲染、直方图、工作分辨率调整和可用调色字段 |
| `src/components/livecam/`、`src/livecam/useLiveControls.ts` | 页面、输入控件、状态提示与安装引导 |
| `electron/livecam/capture.cjs`、`src/app/hooks/useLiveCamCapture.ts` | 追踪成片、复用图库导入、写入调色历史与切换照片 |
| `src/livecam/guides.ts`、`peaking.ts`、`readiness.ts` | 构图线几何与画幅裁切、峰值检测、开始前清单判定 |
| `src/livecam/path.ts`、`pathPlayer.ts`、`bookmarks.ts` | 运镜曲线与校验、60 Hz 播放、机位书签 |
| `src/livecam/useVl2.ts`、`aiControl.ts` | VL2 设置读写、AI 操控接管与手动输入打断 |
| `electron/mcp-livecam-tools.cjs`、`src/mcp/livecamAgent.ts` | MCP 相机推流工具定义与执行 |

## IPC 和会话

| 通道 | 方向与参数 |
|---|---|
| `livecam:getStatus`、`livecam:status` | 拉取状态快照、主进程推送变更 |
| `livecam:setActive`、`livecam:setCamera`、`livecam:setTakeover`、`livecam:setWorldLock` | 渲染端请求，参数为布尔值 |
| `livecam:endSession` | 停止预览、取消成片追踪并复原会话 |
| `livecam:pose`、`livecam:lens` | 渲染端单向发送有限数值 |
| `livecam:previewStart`、`livecam:previewStop` | 开始或停止桌面端收帧 |
| `livecam:framePort`、`livecam:frameAck` | 主进程传送模拟帧端口，渲染端按帧序号确认释放 |
| `livecam:capture`、`livecam:awaitShot` | 触发快门，参数 `{ track }`。凭 `shotId` 等待成片 |
| `livecam:setVl2`、`livecam:touchFocus` | 写入 VL2 白名单设置（按参数需转换类型），点画面对焦 |

相机的 Mode、Streaming、Capture 与模型的 VirtualLens2 和 VRCPA 参数定义在 [OSC_ADDR](../electron/livecam/session.cjs)。首次开相机记录原有状态，再发送位姿、开启 VL2 接管，切换到 Stream 后打开推流。关闭时先复原 Streaming，再复原 Mode，最后将 ExternalPose 清零并复原 VL2 开关。游戏相机已手动关闭时，只发送 VL2 复原指令。离开推流页暂停本地收帧，游戏相机继续工作。关闭功能或正常退出时结束会话。强制结束进程后，需要在游戏内手动检查相机和 VL2 状态。

当 Avatar 的 OSCQuery 树提供本地 Float `VRCPA_CamRoll` 时，机位区显示横滚滑块。滑块的 −180° 到 +180° 对应 OSC 的 −1 到 +1，双击归零。旧 Avatar 可继续使用五轴控制。

提供本地 Float `VRCPA_AnchorWorldLock` 的 Avatar 会显示「世界锁定」。发送 1 时固定当前 Anchor 的世界位置和旋转，机位与镜头子节点仍可调整。发送 0 后，Anchor 重新跟随 Hips。按钮根据 OSCQuery 回读显示状态。

主进程限制快门每秒最多触发一次，冷却期间忽略拍照按钮和空格键的输入。快门前读取相册的有限目录作为基线。成片连续 750 ms 大小稳定后进入 300 ms 候选收集窗口。已启用 VRChat 同步的来源通过 SQLite 账本查询目标路径，其他来源使用现有工作区导入。连拍各自保留快门时的调色，最后一次快门可以自动打开修图。关闭自动修图后仅发送快门。

## 界面

页面分成画面区与下方控制台。控制台从左到右为：左栏分类页（机位与运镜 / 相机）、会话块、机位块、镜头 · 对焦块、拍摄块。画面右上角浮动工具栏放构图线、水平仪、峰值和分辨率提示；左侧显示开始前清单或 AI 状态。

- **会话**：顶部是开始前清单，按 VRChat → OSC → 游戏相机 → VirtualLens2 → VRCPA 插件排序，未完成的步骤给出对应提示与跳转按钮。清单全部完成后出现「开启」；已开启时显示关闭、预览开关与推流状态。
- **机位**：摇杆、升降、转向、移动速度、世界锁定与复位。横滚滑块只在模型提供 `VRCPA_CamRoll` 时出现，不再隐藏整个机位区；不可用时显示原因。
- **发送频率**（运镜块内）：`自动` 手动操控 30 Hz、播放运镜 60 Hz；`操控优先` 全部 30 Hz；`运动优先` 全部 60 Hz（手动也每帧直发）。存于 `settings.livecam.motion`。
- **镜头 · 对焦**：焦距、光圈、曝光，以及对焦方式（点 / 人脸 / 自拍 / 手动）、对焦距离、对焦锁定。左键点画面即把对焦点传给 VL2，需要 VirtualLens2 2.10.2 以上（读取 `_TouchOverride` 判断）。
- **拍摄**：快门、定时 3 秒、拍后进入修图、最近一次成片尺寸。
- **左栏「机位与运镜」**：9 个机位书签（数字键调用、`Ctrl+数字`保存、可重命名），环绕 / 推拉 / 升降 / 摇镜 / 自定义关键帧运镜，可加拍摄点并指定开始前固定世界。
- **右栏「相机」**：对焦速度、人脸追踪速度、画面中显示（自己 / 其他玩家 / UI / 道具）、VL2 内部分辨率、深度修正等疑难开关。改过的值在会话结束时复原。

### 构图辅助

构图线只在预览画布上绘制，不进入 Spout 画面，也不进入成片。样式有三分法、黄金分割、黄金螺旋、黄金三角、对角线、中心、6×4 网格与安全框，可旋转方向、翻转、改颜色和不透明度；`O` 切换样式，`Shift+O` 旋转。画幅遮罩（1:1、4:5、9:16、16:9 等）可配合「拍后按画幅裁切」，在打开修图时从中间裁切。

水平仪比较版块提供的 `_Roll` 回读值；峰值对焦在预览的降采样帧上做边缘检测，两者都由渲染端计算，不经过主进程。

### 分辨率

成片尺寸来自 VRChat 相机的照片设置，画面细节受 VL2 `_Resolution` 限制，两者互相独立。VRChat 没有通过 OSC 设置照片分辨率的端点（`/usercamera/*` 只有 Mode、Streaming、Capture、Zoom、Pose、FocalDistance、Aperture、Exposure 等），因此界面只能读取 VL2 分辨率并比对成片 PNG 的实际尺寸，在画面上提示「照片比渲染小」或「照片比渲染大」，无法代替用户修改。

### 运镜

`path.ts` 生成曲线：环绕绕零位正前方的一点转动，推拉沿视线，升降沿世界 Y，摇镜只改变偏航；自定义关键帧用 Catmull-Rom 插值位置，偏航与横滚走最短方向，镜头值线性插值。

### 运镜曲线窗口

左栏「机位与运镜」里的「曲线」按钮会打开一个浮动窗口，按 AE Flow 的方式编辑速度：

- 每段关键帧一条 cubic-bezier 曲线。两个手柄可直接拖动（也支持方向键微调），横轴是这一段的时间比例，纵轴是进度比例；曲线越陡，相机越快。
- 预设：线性、平滑、缓入、缓出、缓入缓出、正弦、慢起、冲出、回弹、停留。「平滑」正好等于原来的 smoothstep（控制点 1/3,0 与 2/3,1）。
- 曲线窗口顶部是一条时间轴：所有关键帧按时间排开，在轴上滑过即框选，拖动关键帧改时间（整组选中时一起平移），点两帧之间的条选中那一段。预设套到选中的每一段上，选几段就改几段。
- 自定义运镜每一段独立；环绕 / 推拉 / 升降 / 摇镜整段共用一条曲线，写在 `PathOptions.curve`。
- 关键帧时间按 0–1 的比例（`DraftKey.at`）保存，改总时长时整段等比例伸缩；窗口里改单帧时间会被夹在相邻两帧之间。「停留」让相机保持当前帧直到下一帧。
- 通道页签由 `CURVE_CHANNELS` 生成：现在只有「机位」，光圈 / 曝光 / 焦距显示为即将支持。关键帧里其实已经能存这些镜头值，`keyframePath` 的 `lensAt` 会做线性插值；后续开放时只需把注册表里的 `enabled` 改成 true，并在窗口里加对应的曲线读写即可，不需要改数据格式。
- 曲线窗口的播放按钮与左栏共用同一个播放器，任何手动输入、Esc 或关闭相机会立即停止。播放前 `validatePath` 会拒绝超出 ±10 米、俯仰超过 ±80°、时长越界、拍摄点间隔小于 1 秒或越界的运镜。播放以 60 Hz 直写位姿（绕过机位控件的 33 ms 节流），进度只以 10 Hz 推给界面，避免整页重渲染拖慢发送节拍；用户任何手动输入、Esc、关闭相机、切换 Avatar 都会停止播放。拍摄点在对应时间触发快门，Photo 冷却（1 秒）内会被跳过。

## AI 与 MCP

「设置 → AI 访问 → 工具」里有「相机推流」分组和「允许 AI 操控相机推流」开关。开关需要二次确认，并且只有在 VirtualLens2 模式开启时才显示。确认后写入 `mcp.livecam = true`，并默认关闭 `livecam_get_preview` 与 `livecam_set_advanced`；其他工具默认开启。

工具共 14 个：读状态、开关相机、移动、设置机位、设置镜头、设置对焦、世界锁定、显示对象、推流调色、播放运镜、停止运镜、拍照、预览画面、VL2 高级设置。`livecam_get_preview` 抓取一帧推流画面并强制经过隐私遮挡，返回的是图片本身，可能包含其他玩家，因此默认关闭。任何手动输入都会停止 AI 发起的运镜，并在画面上显示「AI 正在操控相机」与停止按钮。

主进程在 `isToolAvailable` 里检查平台为 Windows、VirtualLens2 模式开启、`mcp.livecam` 为真，三者缺一工具就不会出现在 `tools/list` 中。渲染端未打开相机推流页时，工具返回明确的错误而不是静默失败。

## 本地联调

在一个 PowerShell 终端启动模拟器，在另一个终端设置变量并启动沙盒。

```powershell
node scripts/fake-vrchat-osc.cjs --album tmp/livecam-album
```

```powershell
$env:VRCPA_LIVECAM_OSC = '127.0.0.1:9000'
$env:VRCPA_LIVECAM_OSCQUERY = 'http://127.0.0.1:9123'
$env:VRCPA_LIVECAM_FAKE_SPOUT = '1'
$env:VRCPA_LIVECAM_ALBUM = (Join-Path $PWD 'tmp/livecam-album')
npm run sandbox
```

模拟器 800 ms 后将一张 1920×1080 PNG 写入月份目录。交互终端按 `a` 换模型、按 `c` 切换游戏相机、按 `q` 退出。默认测试帧为 1280×720，`VRCPA_LIVECAM_FAKE_SPOUT=1080p` 可发送 1920×1080 的带帧号测试图案。移除模拟环境变量后可连接真实游戏。桌面回归用例会自行启动随机端口的模拟器和独立配置。

```powershell
npm test
npm run test:desktop livecam-desktop engine-golden lut-engine
```

30 分钟稳定性检查需直接运行 Electron 测试。它先执行 30 次页面切换、50 次预览切换和 20 次相机切换，然后每分钟记录帧率和各进程工作集。

```powershell
$env:VRCPA_TEST_LIVECAM_STRESS_SECONDS = '1800'
npx electron scripts/test-livecam-desktop.cjs
```

## 已知行为与限制

- 必须先在游戏内打开相机。关闭时（`Mode=0`）发送 `/usercamera/*` 指令可能被游戏挂起。游戏重启后，拍照模式（`Mode=1`）的 `Zoom` 也可能返回 `"NaN"`，仍可从拍照模式开启推流。切换后若 `Zoom` 仍无效，本软件用 `Mode=2` 和 `Streaming=true` 的回读确认此次推流。
- 推流 Spout 发送端名为 `VRCSender1`。仅关闭相机（`Mode=0`）不会销毁发送端，关闭推流时需先将 `/usercamera/Streaming` 设为 `false`，再复原 `Mode`。
- 游戏内关闭 OSC 时，OSCQuery 仍可能返回部分通用 Avatar 参数，需以 `/usercamera/*` 节点是否存在判断 OSC 连接状态。
- 仅支持 Windows 桌面版（依赖 Spout 共享纹理）。若强制结束进程，无法自动复原，需在游戏内手动恢复相机与 VirtualLens2 状态。
