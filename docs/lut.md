# LUT 导入与导出

[English guide](lut.en.md)

## 导入 `.cube`

1. 顶栏点 **导入预设（.json / .cube）**，选一个 `.cube`。当前有打开的照片时，VRCPA 会套用这个 LUT。
2. 批量导入时，在左侧 **预设 → LUT → 导入 .cube LUT** 选择文件。导入后点卡片应用。预设会保存在当前设备上，网页版使用浏览器的本地存储。
3. 用 **预设浓度** 控制效果。`0%` 关闭 LUT，`100%` 使用完整效果，`150%` 会把效果向外延伸，部分颜色可能达到 0 或 255。应用一个 LUT 预设会像应用其他预设一样重置全局调整，可以再继续调色。白平衡、曝光和曲线等全局调色先计算，导入的 LUT 随后应用。人像精修和后置效果仍按原顺序计算。

| 来源 | 支持范围 | 导入后 |
|---|---|---|
| 3D `.cube` | 2³ 至 129³ | 大于 65³ 的表重采样为 65³ |
| 1D `.cube` | 2 至 65,536 个样点 | 转换为 33³ |

单文件最大 64 MB。一个文件里各有一套 1D 和 3D 表的 `.cube` 暂不支持。保存照片的 `.vrcpa` 会嵌入所引用的 LUT。拷贝照片和对应的 `.vrcpa`，即可在另一台安装了 VRCPA 的电脑上恢复效果。删除 LUT 预设后，已有的嵌入数据仍随照片保留。

## 导出 LUT

打开照片后点 **导出 → 导出 LUT**，选择格式、精度和名称，再点 **导出**。

| 格式 | 精度 | 用法 |
|---|---|---|
| `.cube（通用）` | 17、33、65 | 调色软件或 OBS 的 **应用 LUT** 滤镜。通常从 33 开始。 |
| **Unity 贴图（PNG）** | 16 为 256×16，32 为 1024×32 | Unity 的 2D 查找贴图。VRChat 世界用 Built-in + Post Processing Stack v2 的 LDR 模式。 |

在 OBS 中，给同一张未调色的原图添加 **应用 LUT** 滤镜，选择 `.cube`，将强度设为 `1.0`。避免把 LUT 再次套到已经调色的图上。 [OBS 文档](https://obsproject.com/kb/apply-lut-filter)

## LUT 会保留哪些调整

LUT 记录的是颜色映射。同样的输入颜色始终得到同样的输出颜色。

| 保留方式 | 调整 |
|---|---|
| 直接保留 | 白平衡、曝光、高光滚降、对比度、白色和黑色色阶、色调曲线、混色器（HSL）、鲜艳度、饱和度、颜色分级、当前已套用的 LUT |
| 近似保留 | 高光和阴影按大面积纯色计算。照片里的局部明暗变化可能会有差别。 |
| 需要照片本身 | 去朦胧、清晰度、纹理、锐化、降噪、人像精修、柔光、光晕、背景虚化、蒙版、镜头校正、暗角、颗粒、裁剪、叠加层和输出抖动 |

导出窗口会列出当前启用的排除项。要保留整张照片的编辑效果，请导出照片。

## 在 Unity 中使用

VRChat 官方在 2026-11-19 仍列出 **Unity 2022.3.22f1**。世界工程使用 **Built-in Render Pipeline** 和 **Post Processing Stack v2**。以下设置以 PPv2 的贴图检查为起点。用两张测试条带核对你项目中的实际颜色和方向。 [VRChat 支持版本](https://creators.vrchat.com/sdk/upgrade/current-unity-version/) · [Unity LDR Color Grading](https://docs.unity.cn/Packages/com.unity.postprocessing@3.4/manual/Color-Grading.html)

![VRCPA 的 Unity LUT 导出窗口，格式选为 Unity texture (PNG)，精度为 32](images/lut/vrcpa-unity-export-en.png)

1. 导出 **Unity 贴图（PNG）**，精度选 **32**。在 Unity 中将未调色的原图放到使用 `Unlit/Texture` 的 `Quad` 上，让相机正对原图。原图导入时勾选 **sRGB (Color Texture)**。
2. 相机添加 **Post-process Layer**，选择覆盖 Volume 所在层的 **Layer**。在场景中创建 **Post-process Volume**，勾选 **Is Global**，新建 Profile。
3. 在 Profile 中添加 **Color Grading**，将 **Mode** 设为 **Low Definition Range**，启用 **Lookup Texture**，选择 `_LUT32.png`，将 **Contribution** 设为 `1`。测试时保持其他颜色调整和特效为默认。
4. 对 **LUT PNG** 设置 `Texture Type = Default`，关闭 `sRGB (Color Texture)` 和 `Generate Mip Maps`，使用 `Compression = None`、`Filter Mode = Bilinear`、`Wrap Mode = Clamp`、`Aniso Level = 0`，保留原始贴图尺寸，再点 **Apply**。出现 **Fix** 时，可以用它调整并复查导入设置。 [PPv2 导入检查代码](https://github.com/Unity-Technologies/FPSSample/blob/master/Packages/com.unity.postprocessing/PostProcessing/Editor/Effects/ColorGradingEditor.cs)
5. 先用[恒等条带](images/lut/identity_LUT32.png)切换效果开关，再把[色卡](images/lut/verification-chart.png)和[绿通道条带](images/lut/green-direction_LUT32.png)一起加载，与 [VRCPA 参考图](images/lut/verification-green-vrcpa.png)并排检查。

URP 可在 **Global Volume → Color Lookup** 中试用同一张条带，开启相机后处理，选择 LDR，令渲染管线的 LUT Size 与贴图的 16 或 32 匹配。HDRP、PPv2 的 HDR 和需要对数编码 LUT 的模式超出本导出格式的支持范围。VRChat Avatar 的可用组件不含这套后处理。 [URP Color Lookup](https://docs.unity3d.com/Packages/com.unity.render-pipelines.universal@14.0/api/UnityEngine.Rendering.Universal.ColorLookup.html) · [Avatar 可用组件](https://creators.vrchat.com/avatars/whitelisted-avatar-components/whitelisted-avatar-components/)

## 常见问题

- **颜色略有差异。** Unity 条带使用 8 位颜色，16 级比 32 级更容易出现细小色阶差。高光和阴影本身也是近似。先用 32 级条带和恒等条带做对照，再核对 Unity 的 Color Space、LDR 模式、LUT 贴图的 sRGB 和压缩设置。
- **颜色变得过暗或绿色方向不对。** 对照原图与 LUT 两者的不同 sRGB 设置。使用未调色的原图，关闭其他后处理，再用上面的绿通道条带检查。
- **照片提示 LUT 不可用。** VRCPA 会先显示未套用该 LUT 的效果。使用带嵌入数据的 `.vrcpa` 打开照片，或重新导入原 `.cube`。
