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

相机的 Mode、Streaming、Capture 与模型的 VirtualLens2 和 VRCPA 参数定义在 [OSC_ADDR](../electron/livecam/session.cjs)。首次开相机记录原有状态，再发送位姿、开启 VL2 接管，切换到 Stream 后打开推流。关闭时先复原 Streaming，再复原 Mode，最后将 ExternalPose 清零并复原 VL2 开关。游戏相机已手动关闭时，只发送 VL2 复原指令。离开推流页暂停本地收帧，游戏相机继续工作。关闭功能或正常退出时结束会话。强制结束进程后，需要在游戏内手动检查相机和 VL2 状态。

当 Avatar 的 OSCQuery 树提供本地 Float `VRCPA_CamRoll` 时，机位区显示横滚滑块。滑块的 −180° 到 +180° 对应 OSC 的 −1 到 +1，双击归零。旧 Avatar 可继续使用五轴控制。

提供本地 Float `VRCPA_AnchorWorldLock` 的 Avatar 会显示「世界锁定」。发送 1 时固定当前 Anchor 的世界位置和旋转，机位与镜头子节点仍可调整。发送 0 后，Anchor 重新跟随 Hips。按钮根据 OSCQuery 回读显示状态。

主进程限制快门每秒最多触发一次，冷却期间忽略拍照按钮和空格键的输入。快门前读取相册的有限目录作为基线。成片连续 750 ms 大小稳定后进入 300 ms 候选收集窗口。已启用 VRChat 同步的来源通过 SQLite 账本查询目标路径，其他来源使用现有工作区导入。连拍各自保留快门时的调色，最后一次快门可以自动打开修图。关闭自动修图后仅发送快门。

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

- VRChat 内置相机未打开时，`/usercamera/*` 会被游戏挂起且 `/usercamera/Zoom` 返回 `"NaN"`；必须先在游戏内打开相机后再开启推流或拍照。
- 推流 Spout 发送端名为 `VRCSender1`。仅关闭相机（`Mode=0`）不会销毁发送端，关闭推流时需先将 `/usercamera/Streaming` 设为 `false`，再复原 `Mode`。
- 游戏内关闭 OSC 时，OSCQuery 仍可能返回部分通用 Avatar 参数，需以 `/usercamera/*` 节点是否存在判断 OSC 连接状态。
- 仅支持 Windows 桌面版（依赖 Spout 共享纹理）。若强制结束进程，无法自动复原，需在游戏内手动恢复相机与 VirtualLens2 状态。
