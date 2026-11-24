# 相机推流开发指南

Windows 桌面版在「设置 → 额外功能 → VirtualLens2 模式」开启入口。VRChat 内需要启用 OSC，并先手动打开游戏相机。Avatar 的 VirtualLens2 和 VRCPA 插件负责机位接管。插件安装包与 Unity 交接文档在 [VRCPA_For_Unity](https://github.com/sukiromu52/VRCPA_For_Unity)。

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

## IPC 和会话

| 通道 | 方向与参数 |
|---|---|
| `livecam:getStatus`、`livecam:status` | 拉取状态快照、主进程推送变更 |
| `livecam:setActive`、`livecam:setCamera`、`livecam:setTakeover` | 渲染端请求，参数为布尔值 |
| `livecam:endSession` | 停止预览、取消成片追踪并复原会话 |
| `livecam:pose`、`livecam:lens` | 渲染端单向发送有限数值 |
| `livecam:previewStart`、`livecam:previewStop` | 开始或停止桌面端收帧 |
| `livecam:framePort`、`livecam:frameAck` | 主进程传送模拟帧端口，渲染端按帧序号确认释放 |
| `livecam:capture`、`livecam:awaitShot` | 触发快门，参数 `{ track }`。凭 `shotId` 等待成片 |

相机的 Mode、Streaming、Capture 与模型的 VirtualLens2 和 VRCPA 参数定义在 [OSC_ADDR](../electron/livecam/session.cjs)。首次开相机记录原有状态，再发送五轴位姿、开启 VL2 接管，切换到 Stream 后打开推流。关闭时先复原 Streaming，再复原 Mode，最后将 ExternalPose 清零并复原 VL2 开关。游戏相机已手动关闭时，只发送 VL2 复原指令。离开推流页暂停本地收帧，游戏相机继续工作。关闭功能或正常退出时结束会话。强制结束进程后，需要在游戏内手动检查相机和 VL2 状态。

快门前读取相册的有限目录作为基线。成片连续 750 ms 大小稳定后进入 300 ms 候选收集窗口。已启用 VRChat 同步的来源通过 SQLite 账本查询目标路径，其他来源使用现有工作区导入。连拍各自保留快门时的调色，最后一次快门可以自动打开修图。关闭自动修图后仅发送快门。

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

## 实测检查点

| 检查点 | 结果 |
|---|---|
| RT-1、RT-2 | 实机确认 OSCQuery 参数、OSC 关闭时的空树行为、游戏内先开相机的限制，以及快门和推流的设值语义。见 [TODO-91](../task/todo-91.md)。 |
| RT-3 | 实机确认五轴方向。见 [TODO-94](../task/todo-94.md)。 |
| RT-4 | 实机确认 `VRCSender1`、3840×2160 共享纹理、色彩与 Streaming 的关闭行为。见 [TODO-92](../task/todo-92.md)。 |
| RT-5 | 模拟器已覆盖拍照、连拍、两类工作区和关闭自动修图。真实相册路径、分辨率和延迟待 VRChat 复测。 |
| RT-6 | 本地桌面流程、30 分钟稳定性和 Windows 原生收帧已验证。完整游戏内操作与复原则待 VRChat 实机复验。见 [TODO-101](../task/todo-101.md)。 |
