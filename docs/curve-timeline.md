# 运镜曲线与 AE 式时间轴开发者文档

## 1. 核心语义：整段曲线作用于「首帧 → 末帧」

时间轴横轴统一为**真实秒数**（范围 `0 .. customDuration`，1–120 s，精度 `0.01 s`）。每个关键帧在时间轴上是一个独立点（不画帧间连线），仅记录到达时间 `t`、机位姿态 `pose` 与可选单帧停留标记 `ease.hold`。

多选区间 `[a, b]` 套用曲线 $c(x)$ 时：

- **端点不动**：$t_a$、$t_b$ 保持原时间；
- **中间帧按逆曲线重排到达时间**：

$$D = \text{base}_b - \text{base}_a, \quad x_i = \frac{\text{base}_i - \text{base}_a}{D}, \quad t_i = \text{base}_a + D \cdot c^{-1}(x_i)$$

```text
原始均匀分布:   ●────────●────────●────────●   (t = 0, 2, 4, 6 s)
套用「缓入」:   ●─────────────●───────●────●   (前段慢、后段快，中间点后移)
套用「缓出」:   ●────●───────●─────────────●   (前段快、后段慢，中间点前移)
```

空间轨迹仍由 Catmull-Rom 沿关键帧顺序插值，只改变各帧到达时间分布，即改变整段速度曲线。当区间只有 2 帧（无中间帧可移）时，`applySpan` 会同步将曲线写入两端手柄，使 2 帧路径按教科书贝塞尔曲线播放；3 帧及以上则清空两端 `out / in` 手柄（保留 `hold`）避免双重缓动。

## 2. 非破坏性 `EaseSpan.base` 与零漂移

每条生效的曲线区间以 `EaseSpan { id, from, to, preset, curve, base[] }` 保存在 `PathDraft.spans` 中：

- `base[]` 是套用前的未缓动时间快照（长度 `to - from + 1`）。
- 拖动手柄反复微调（`reapplySpan`）或对同一 `[from, to]` 切换预设时，永远从 `base[]` 重新计算，**不以当前显示时间作为输入**，因此连续微调几十次也不会产生舍入叠加漂移。
- 手动拖动区间内的单帧（`retimeWithSpans`）时，用正向曲线反推回基线：$\text{base}_i = t_a + D \cdot c((t - t_a)/D)$，再重算整段，使曲线区间继续成立。
- 点击「还原」（`resetSpan`）用 `base[]` 精确恢复原时间并移除该记录。
- 区间互不重叠：新套用的不同区间会清除与之重叠的旧记录，并以当前显示时间建立新 `base`。

## 3. 为什么禁用越界回弹（`backOut`）

整段重排依赖逆函数 $c^{-1}(y)$（实现为交换贝塞尔控制点 $x/y$ 分量）。`backOut` 的控制点 $y_1 = 1.22 > 1$，曲线在 $[0, 1]$ 上非单调、同一进度 $y$ 对应多个时间 $x$，数学上不可逆，因此整段模式下 `curveIsSpanable` 返回 `false` 并禁用该按钮；手柄拖拽也由 `monotoneCurve` 夹紧在 $x, y \in [0, 1]$ 且 $x_1 \le x_2, y_1 \le y_2$。预设运镜（环绕 / 推拉 / 升降 / 摇镜）直接正向采样 $c(x)$，仍可使用 `backOut`。

## 4. `DraftKey.t` 与时长变更规则

- 关键帧存储单位为秒（`DraftKey.t`），与拍摄点 `d.shots` 一致。
- 修改 `customDuration`（总时长）相当于改画布长度：**已有点不按比例缩放**，只夹紧到 `[0, customDuration]`，同时过滤超出新时长的拍摄点；再调大时长不会回滚已夹紧的点（需恢复可使用撤销栈 `Ctrl+Z`）。
- 自定义播放使用 `keyframePath(draftKeys(d), 'linear', { duration: draftDuration(d) })`，当总时长大于最后一帧时间时，末帧之后保持末帧姿态直到跑满时长。

## 5. 镜头关键帧通道（光圈 / 曝光 / 焦距）

`aperture`、`exposure`、`zoom` 三个镜头通道以独立轨道 `PathDraft.lensTracks[channel] = { keys: LensKey[], spans: EaseSpan[] }` 存储，与机位关键帧解耦，因此**预设运镜**（如推拉 + 变焦形成希区柯克变焦、环绕 + 景深呼吸）与**自定义关键帧**都可叠加镜头动画：

- 0 帧不接管该参数（保持 VRChat 当前镜头值）；1 帧保持常值；2 帧及以上按 `sampleLensTrack` 插值，支持逐段 `hold`、`cubicBezierEase` 手柄与多帧 `EaseSpan` 整段重排。
- `buildDraftPath` 通过 `withLensTracks` 把非空镜头轨道叠加到任意 `CameraPath`，播放（60 Hz）与标尺 scrub 共用同一采样结果。
- 镜头通道同时支持「数值曲线」（横轴时间、纵轴实际光学量程 `f/` / `EV` / `mm` 或 `%`）与「缓动曲线」（0–100% 贝塞尔手柄）双视图，并纳入同一 50 步撤销/重做栈。

## 6. 模块分工

| 模块 | 职责 |
|---|---|
| `src/livecam/timeline.ts` | 纯函数时间核心：视野缩放平移、曲线反解、整段 `EaseSpan` 重排、拖拽/吸附/增删、框选与刻度（无 React / DOM） |
| `src/livecam/pathDraft.ts` | 草稿状态（含 `lensTracks`）、`sortTimedKeys` 排序与 span 下标同步、`buildDraftPath` 与 50 步撤销/重做历史栈 |
| `src/livecam/path.ts` | 路径采样（`keyframePath` / `presetPath` / `sampleLensTrack` / `withLensTracks` / `samplePathAt`）与合法性校验 |
| `src/components/livecam/LiveCamCurveTimeline.tsx` | AE 式泛型 SVG 时间轴交互（机位与镜头通道共用） |
| `src/components/livecam/LiveCamEaseGraph.tsx` | 0–100% 贝塞尔缓动曲线图（手柄拖动本地预览，松手提交） |
| `src/components/livecam/LiveCamLensGraph.tsx` | 镜头通道数值曲线图（实际光学刻度、节点拖拽、双击插帧与空态引导） |
| `src/components/livecam/LiveCamCurveWindow.tsx` | HeroUI 通道页签、工具条、预设面板与多通道编排 |
| `src/components/livecam/LiveCamCurveKeyList.tsx` | 右栏关键帧时间输入、镜头数值滑块、单帧停留、删除与均匀分布 |
