<div align="center">

# Rom Photo Studio

**A desktop photo editor for Windows with a linear-light pipeline and on-device AI masking.**

English · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

[Download](https://github.com/sukiromu52/Rom-Photo-Studio/releases) · [Features](#features) · [Build from source](#build-from-source) · [Shortcuts](#keyboard-shortcuts)

</div>

<!-- Add a screenshot at docs/screenshot.png and uncomment:
<p align="center"><img src="docs/screenshot.png" alt="Rom Photo Studio, Develop module" width="100%"></p>
-->

Rom Photo Studio (RPS) is a non-destructive photo editor for Windows built around two modules: a Library to browse, rate and cull your photos, and a Develop module to edit them. Edits are kept in sidecar files next to the originals, so your pictures are never modified or overwritten. All image processing runs on the GPU in 32-bit floating point, and every AI model runs locally. Nothing is uploaded.

## Features

**Editing**
- **Basic**: white balance (with a selector), exposure, contrast, highlights, shadows, whites, blacks, texture, clarity, dehaze, vibrance, saturation, and Auto.
- **Tone Curve**: parametric curve plus point curves for RGB, red, green and blue.
- **Color Mixer**: hue, saturation and luminance for eight color bands.
- **Color Grading**: shadow, midtone, highlight and global wheels, with blending and balance.
- **Detail**: sharpening (amount, radius, detail, masking) and luminance and color noise reduction.
- **Effects & Optics**: post-crop vignetting, grain, lens distortion, lens vignetting and chromatic aberration.
- **Crop & Geometry**: aspect presets, free crop, straighten (drag on the photo or use the slider), 90° rotation and flips.

**AI, on device**
- **Masking**: one-click Subject, Sky and Background; People parts (face and body skin, hair, eyebrows, eye sclera, iris, lips, teeth, clothes); Landscape elements (sky, vegetation, water, mountains, architecture, ground).
- Manual masks: brush, linear gradient, radial gradient, color range and luminance range. Components combine with add, subtract and intersect, and each mask can have its own curve, color mixer and color grading.
- **AI Portrait**: skin smoothing with guided-filter frequency separation, even skin tone, brightening, face slimming driven by facial landmarks, eye brightening and teeth whitening.

**Workflow**
- **Workspace folder**: photos in the folder appear in the Library, and imports are copied into it.
- **Non-destructive**: edits, history, snapshots, ratings, flags and color labels are saved to a `.rps` file next to each photo and loaded the next time you open it.
- Presets with an amount slider (10 built-in plus your own), snapshots, full history, before/after split view and clipping warnings.
- Copy and paste settings, or sync them to every photo that passes the current filter.
- **Export**: JPEG, PNG or WebP. You can choose the destination folder, what happens to existing files, file naming, resizing, a watermark and post-export actions. Defaults are saved in Settings.
- **Auto save** at a configurable interval, with an optional save when you switch photos.
- **Interface**: English, Japanese and Simplified Chinese; dark, light or system theme.

## Download

1. Download the latest `RPS-Setup-x.y.z.exe` from [Releases](https://github.com/sukiromu52/Rom-Photo-Studio/releases).
2. Run the installer. You can choose the install folder, and it creates desktop and Start menu shortcuts.
3. Launch **Rom Photo Studio**, pick your language, then choose or create a workspace folder.

The installer includes every AI model, so it works offline and does not need Node.js.

> The installer is not code-signed, so Windows SmartScreen may show "Windows protected your PC". Click **More info → Run anyway**.

**Requirements**
- Windows 10 or 11 (64-bit)
- A GPU with WebGL 2 and floating-point render targets (`EXT_color_buffer_float`). Most GPUs from the last several years qualify.
- 8 GB of RAM or more is recommended for AI masks on large photos.

**Supported files**: JPEG, PNG, WebP, AVIF, BMP and GIF. For camera RAW files (ARW, CR2, CR3, NEF, DNG, ORF, RW2, PEF, RAF, SRW), RPS edits the full-size JPEG preview embedded in the file. It does not demosaic the raw sensor data.

## Build from source

Requires **Node.js 18+** (22 LTS recommended) on Windows 10 or 11.

```bash
npm install          # install dependencies
npm run fetch-assets # download AI models and copy the wasm runtimes (~277 MB, once)
npm run app          # build and run the desktop app
```

On Windows you can also double-click `一键启动.bat`. It checks dependencies, downloads the assets, builds and launches the app.

| Command | What it does |
| --- | --- |
| `npm run dev` | Web build at http://localhost:5173 for UI work. Workspaces, saving and folder export are desktop-only. |
| `npm run app` | Build, then run in Electron |
| `npm run pack` | Package without an installer: `release/win-unpacked/RPS.exe` |
| `npm run dist` | Build the NSIS installer: `release/RPS-Setup-x.y.z.exe` |
| `npm run check-assets` | Verify assets without downloading; exits with 1 if anything is missing |

### AI assets

`public/models/`, `public/ort/` and `public/mediapipe/` are not committed:

- The models total about 277 MB, and `rmbg-1.4-fp32.onnx` alone is 168 MB, which is over GitHub's 100 MB per-file limit.
- The wasm runtimes are byte-for-byte copies of files already in `node_modules`.

`npm run fetch-assets` rebuilds these folders from `scripts/assets.manifest.json`. It copies the wasm files from `node_modules` and downloads each model from a pinned commit URL, then checks its SHA-256. Use `node scripts/fetch-assets.mjs --force` to download everything again.

| File | Used for | Source |
| --- | --- | --- |
| `rmbg-1.4-fp32.onnx` | Subject and background | [briaai/RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) |
| `face-parsing-quant.onnx` | Face parts (19 classes) | [jonathandinu/face-parsing](https://huggingface.co/jonathandinu/face-parsing) |
| `segformer-b0-ade-quant.onnx` | Sky and landscape (ADE20K) | [Xenova/segformer-b0-finetuned-ade-512-512](https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512) |
| `selfie_multiclass_256x256.tflite` | Person, hair, skin, clothes | MediaPipe model repository |
| `face_landmarker.task` | Facial landmarks (iris, face slimming) | MediaPipe model repository |

After upgrading `onnxruntime-web` or `@mediapipe/tasks-vision`, the script reports which SHA-256 values in the manifest are out of date. Update them in `scripts/assets.manifest.json`.

## Keyboard shortcuts

| Action | Keys | Action | Keys |
| --- | --- | --- | --- |
| Library / Develop | `G` / `D` | Crop tool | `R` |
| Save photo / Save all | `Ctrl+S` / `Ctrl+Shift+S` | Masking tool | `M` |
| Import | `Ctrl+Shift+I` | Mask overlay | `O` |
| Export | `Ctrl+Shift+E` | White balance selector | `W` |
| Settings | `Ctrl+,` | Brush size | `[` / `]` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` | Show original (hold) | `\` |
| Copy / Paste settings | `Ctrl+Shift+C` / `Ctrl+Shift+V` | Before/after split | `Y` |
| Zoom in / out / fit | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Clipping warning | `J` |
| Toggle 1:1 | `Z` | Rating | `0`–`5` |
| Pan (hold) | `Space` | Pick / Reject / Unflag | `P` / `X` / `U` |

## How it works

- **Engine**: WebGL 2 with RGBA16F/32F render targets. Adjustments run in linear light, and edge-aware effects such as clarity, dehaze and skin smoothing use guided filters. Previews render only the visible part of the viewport; export renders the full resolution in tiles.
- **AI**: ONNX Runtime Web (multithreaded WASM in a worker) and MediaPipe Tasks Vision. The Electron window is cross-origin isolated so WASM threads are available.
- **Desktop shell**: Electron with context isolation and a sandboxed renderer. The page reaches the file system only through a small preload API, and file access is limited to the current workspace and the export folder you choose.
- **UI**: React 19, [HeroUI v3](https://github.com/heroui-inc/heroui) and Tailwind CSS v4.

```
electron/          main process, preload API, native dialog strings
src/engine/        WebGL pipeline, shaders, geometry, image loading
src/ai/            segmentation models and the ONNX worker
src/components/    panels, dialogs, shared UI
src/i18n/          en / ja / zh dictionaries
src/settings/      app settings (language, theme, saving, export defaults)
scripts/           asset manifest and fetch script
```

## Troubleshooting

**Model download fails with a certificate error or `fetch failed`**
Some corporate proxies and antivirus tools intercept HTTPS, and Node rejects their certificates. The script falls back to the system `curl` automatically. If it still fails, set `NODE_EXTRA_CA_CERTS` to your system root certificate, or on Node 22.15+ run:

```bash
set NODE_OPTIONS=--use-system-ca
npm run fetch-assets
```

**The packaged app opens to a blank window, or AI features do not work**
`public/models` is probably missing. Run `npm run fetch-assets`, then `npm run pack` again.

**`public/models` does not appear in `git status`**
That is expected; see [AI assets](#ai-assets).

## License

The source code of Rom Photo Studio is licensed under the [GNU General Public License v3.0 or later](LICENSE).

The AI models are separate works and keep their own licenses. **Several of them are for non-commercial use only**, so the GPL on this code does not let you use them commercially:

| Model | Used for | License |
|---|---|---|
| [BRIA RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) | Subject / background | Non-commercial only |
| [NVIDIA SegFormer-B0 (ADE20K)](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512) | Sky / landscape | Non-commercial only (research or evaluation) |
| [face-parsing](https://huggingface.co/jonathandinu/face-parsing) | Face parts | Non-commercial only (NVIDIA base model, CelebAMask-HQ data) |
| MediaPipe Face Landmarker, Selfie Multiclass | Face landmarks, people parts | Apache-2.0 |

If you fork this project for commercial use, replace those models or get commercial licenses from their owners. Full terms and the licenses of bundled libraries are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [`licenses/`](licenses). The installer also ships them as `THIRD_PARTY_NOTICES.txt` in the app folder.

VRChat is a trademark of VRChat Inc. X is a trademark of X Corp. Rom Photo Studio is an independent project and is not affiliated with or endorsed by any of them.

