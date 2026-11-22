# Import and export LUTs

[中文使用指南](lut.md)

## Import a `.cube` file

1. Use **Import preset (.json / .cube)** in the top bar to import one `.cube` file. VRCPA applies it to the open photo.
2. To import several files, go to **Presets → LUT → Import .cube LUT** in the left panel. Click a card to apply it. Presets are saved on the current device. The web version uses browser storage.
3. Adjust **Preset Amount** to control the effect. `0%` turns off the LUT and `100%` applies it at full strength. `150%` extrapolates the effect, so some colors may reach 0 or 255. Applying a LUT preset resets global adjustments like other presets. You can then continue editing. Global color adjustments such as white balance, exposure, and curves run before the imported LUT. Portrait retouching and later effects keep their place in the pipeline.

| Input | Supported size | Imported result |
|---|---|---|
| 3D `.cube` | 2³ to 129³ | Tables above 65³ are resampled to 65³ |
| 1D `.cube` | 2 to 65,536 samples | Converted to 33³ |

The limit is 64 MB per file. Files containing both a 1D and a 3D table are unsupported. A saved photo’s `.vrcpa` embeds its referenced LUTs. Copy the photo and its `.vrcpa` together to restore the look in VRCPA on another computer. Deleting a LUT preset leaves the embedded photo data available.

## Export a LUT

With a photo open, choose **Export → Export LUT**. Select the format and precision, enter a name, then click **Export**.

| Format | Precision | Where to use it |
|---|---|---|
| **.cube (universal)** | 17, 33, or 65 | Color-grading tools or the OBS **Apply LUT** filter. Start with 33. |
| **Unity texture (PNG)** | 16 gives 256×16, 32 gives 1024×32 | A 2D lookup strip. For VRChat worlds, use Built-in with Post Processing Stack v2 in LDR mode. |

In OBS, add an **Apply LUT** filter to the ungraded source, choose the `.cube`, and set **Amount** to `1.0`. Applying the LUT to an already graded image doubles the effect. [OBS guide](https://obsproject.com/kb/apply-lut-filter)

## What a LUT carries over

A LUT maps each input color to an output color. Equal inputs produce equal outputs anywhere in the image.

| Treatment | Adjustments |
|---|---|
| Included | White balance, exposure, highlight roll-off, contrast, whites and blacks, tone curve, HSL, vibrance, saturation, color grading, and the applied LUT |
| Approximated | Highlights and shadows are evaluated as if applied to a large area of flat color. Tonal changes around edges and details can differ. |
| Depend on the photo | Dehaze, clarity, texture, sharpening, noise reduction, portrait retouching, soft glow, bloom, background blur, masks, lens correction, vignette, grain, cropping, overlays, and output dithering |

The export dialog lists active exclusions. Export the photo to preserve its full edit.

## Use the LUT in Unity

On 2026-11-19, VRChat still lists **Unity 2022.3.22f1**. Use **Built-in Render Pipeline** with **Post Processing Stack v2** for a VRChat world. The settings below follow the PPv2 import check. Use both test strips to check color and orientation in your project. [VRChat Unity version](https://creators.vrchat.com/sdk/upgrade/current-unity-version/) · [Unity LDR Color Grading](https://docs.unity.cn/Packages/com.unity.postprocessing@3.4/manual/Color-Grading.html)

![VRCPA export dialog with Unity texture (PNG) and precision 32 selected](images/lut/vrcpa-unity-export-en.png)

1. Export a **Unity texture (PNG)** at precision **32**. In Unity, place the ungraded source on a `Quad` with an `Unlit/Texture` material and point the camera at it. Enable **sRGB (Color Texture)** for the source photo.
2. Add **Post-process Layer** to the camera and include the layer of your volume. Add a **Post-process Volume**, select **Is Global**, and create a Profile.
3. Add **Color Grading**, set **Mode** to **Low Definition Range**, enable **Lookup Texture**, and assign `_LUT32.png`. Set **Contribution** to `1`. Leave other color controls and effects at their defaults during the comparison.
4. For the **LUT PNG**, set `Texture Type = Default`. Turn off `sRGB (Color Texture)` and `Generate Mip Maps`. Set `Compression = None`, `Filter Mode = Bilinear`, `Wrap Mode = Clamp`, and `Aniso Level = 0`. Keep the original dimensions and click **Apply**. If PPv2 offers **Fix**, use it and review the resulting settings. [PPv2 import checks](https://github.com/Unity-Technologies/FPSSample/blob/master/Packages/com.unity.postprocessing/PostProcessing/Editor/Effects/ColorGradingEditor.cs)
5. Start by toggling the [identity strip](images/lut/identity_LUT32.png). Then use the [test chart](images/lut/verification-chart.png) with the [green-direction strip](images/lut/green-direction_LUT32.png) and compare the Unity Game view with the [VRCPA reference](images/lut/verification-green-vrcpa.png).

For URP, try the same strip in **Global Volume → Color Lookup**. Enable camera post-processing, choose LDR, and set the pipeline LUT Size to match the strip’s 16 or 32. HDRP, the PPv2 HDR workflow, and modes that require log-encoded LUTs are out of scope for this export. VRChat avatars cannot attach this post-processing stack. [URP Color Lookup](https://docs.unity3d.com/Packages/com.unity.render-pipelines.universal@14.0/api/UnityEngine.Rendering.Universal.ColorLookup.html) · [Allowed avatar components](https://creators.vrchat.com/avatars/whitelisted-avatar-components/whitelisted-avatar-components/)

## Troubleshooting

- **Colors are slightly different.** Unity strips use 8-bit color and 16 samples per axis can show more quantization than 32. Highlights and shadows are also approximated. Start with a 32-size strip and an identity check, then verify Unity’s Color Space, LDR mode, LUT sRGB option, and compression.
- **The image looks too dark or green responds in the wrong direction.** Check the sRGB flags separately for the source photo and the lookup texture. Use an ungraded source, disable other effects, and compare with the green-direction reference above.
- **A photo reports a missing LUT.** VRCPA shows the photo with that LUT temporarily ignored. Reopen the photo with an `.vrcpa` that embeds the LUT, or import the original `.cube` again.
