# Third-party notices

VRC Photo Atelier's own source code is licensed under the GNU General Public License v3.0 or later (see `LICENSE`).
That license covers only this project's code. The AI models and libraries listed below are separate works
with their own licenses, and those licenses still apply when you use or redistribute them with this program.

## AI models

The model files are not stored in this repository. `npm run fetch-assets` restores only the bundled MediaPipe
models and runtimes from `scripts/assets.manifest.json`. RMBG-1.4, PP-MobileSeg-Base, UPerNet + ConvNeXt-Tiny,
and the anime privacy-cover models are optional downloads listed in `electron/optional-models.json`, excluded
from release builds even when old copies remain in `public/`.
Settings → Extra features shows their terms separately. Users must acknowledge each model before downloading;
files are stored in the application user-data directory and activated only after SHA-256 verification.
Acknowledgment is not a grant of rights. In particular, an absent license must not be interpreted as permission.

**Each model keeps its own license.** A free application does not expand those permissions.
RMBG-1.4 is source-available and limited to non-commercial use. That non-commercial clause stands alone:
PP-MobileSeg-Base is Apache-2.0, UPerNet + ConvNeXt-Tiny is MIT, the deepghs models are MIT, and the two
bundled MediaPipe weights are Apache-2.0 on their own model cards. Provenance, versions, and hashes are in
`licenses/SOURCES.md`. Both scene models were trained on ADE20K. The dataset has separate terms of use
(<https://ade20k.csail.mit.edu/terms>, linked from
[ADE20K@df5ee67](https://github.com/CSAILVision/ADE20K/blob/df5ee67bfe143f3e0cbd5d3929aeeb817a256cbc/README.md)).
That terms page did not load on 2026-11-27, so this notice does not restate the dataset clause.
The Apache-2.0 and MIT texts below are the licenses of the published model code and the exported weights.
Forking this project's own code does not grant a model license. The GPL on this project's code does not
give you rights to the models.

| Model | Used for | Owner | License |
|---|---|---|---|
| [RMBG-1.4](https://huggingface.co/briaai/RMBG-1.4) | Subject / background masks | BRIA AI | `bria-rmbg-1.4`: source-available, **non-commercial use only**; commercial use needs an agreement with BRIA. Model card and terms: <https://huggingface.co/briaai/RMBG-1.4> |
| [PP-MobileSeg-Base, ADE20K](https://huggingface.co/srom5/pp-mobileseg-base-ade20k-onnx/tree/3d2263fef56e6e9ad46292c76df5bde354ff9261) | Sky and landscape masks (lite) | PaddlePaddle Authors (PaddleSeg) | Apache License 2.0. Upstream: [PaddleSeg@3c4db66de1d9d59d0628ed87590b6308a2f4aa2a](https://github.com/PaddlePaddle/PaddleSeg/tree/3c4db66de1d9d59d0628ed87590b6308a2f4aa2a); `paddleseg/__init__.py` at that commit says "Copyright (c) 2020 PaddlePaddle Authors". Export license text: [LICENSE](https://huggingface.co/srom5/pp-mobileseg-base-ade20k-onnx/blob/3d2263fef56e6e9ad46292c76df5bde354ff9261/LICENSE). ADE20K dataset terms are separate; see `licenses/SOURCES.md`. Full Apache text: `licenses/Apache-2.0.txt` |
| [UPerNet + ConvNeXt-Tiny, ADE20K](https://huggingface.co/srom5/upernet-convnext-tiny-ade20k-onnx/tree/816f06ba45c465de97342e5e5832d62d82fc4f38) | Sky and landscape masks (high detail) | Meta Platforms, Inc. and affiliates; OpenMMLab | MIT. Upstream weights: [openmmlab/upernet-convnext-tiny@876ffc56b819a829448f7e81e9f8606deef6fb65](https://huggingface.co/openmmlab/upernet-convnext-tiny/tree/876ffc56b819a829448f7e81e9f8606deef6fb65) (model card `license: mit`). Export license text: [LICENSE](https://huggingface.co/srom5/upernet-convnext-tiny-ade20k-onnx/blob/816f06ba45c465de97342e5e5832d62d82fc4f38/LICENSE), stating "Copyright (c) Meta Platforms, Inc. and affiliates" and "Copyright (c) OpenMMLab". The export README names [facebookresearch/ConvNeXt](https://github.com/facebookresearch/ConvNeXt) as the backbone repository. ADE20K dataset terms are separate; see `licenses/SOURCES.md` |
| [anime_censor_detection v1.0_s](https://huggingface.co/deepghs/anime_censor_detection) | Privacy cover: finds sensitive areas before images are sent to AI | deepghs | MIT License (stated on the model card) |
| [anime_rating mobilenetv3_v1_pruned_ls0.1](https://huggingface.co/deepghs/anime_rating) | Privacy cover: checks the covered image before it is sent | deepghs | MIT License (stated on the model card) |
| [Face Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker) (`face_landmarker.task`, float16, bucket version 1) | Face landmarks for portrait tools | Google | Apache License 2.0, stated on the model cards of the three networks in the bundle: [BlazeFace short range](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf), [Face Mesh V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf), and [Blendshape V2](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf). The BlazeFace card says surveillance and identity recognition are out of scope. Download URL, SHA-256, and card hashes: `licenses/SOURCES.md`. Full text: `licenses/Apache-2.0.txt` |
| [Selfie Multiclass Segmentation](https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter) (`selfie_multiclass_256x256.tflite`, float32, bucket version 1) | Person / hair / skin / clothes masks | Google (model card author Adel Ahmadyan) | Apache License 2.0, stated on the [Multiclass Segmentation model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf) (model date May 10, 2023). The card says surveillance and identity recognition are out of scope, and that the model is for interactive entertainment and video conferencing rather than life-critical decisions or pixel-perfect masks. Provenance: `licenses/SOURCES.md`. Full text: `licenses/Apache-2.0.txt` |

The models are loaded as data files at run time. The project's GPL does not replace their individual terms.

## Runtime libraries with bundled WebAssembly

| Library | License |
|---|---|
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) (`public/ort/`) | MIT, Copyright (c) Microsoft Corporation. Full text: `licenses/onnxruntime-LICENSE.txt` |
| [MediaPipe Tasks Vision](https://github.com/google-ai-edge/mediapipe) (`public/mediapipe/`) | Apache License 2.0, Copyright Google LLC. Full text: `licenses/Apache-2.0.txt` |
| [@napolab/texture-bridge](https://github.com/naporin0624/electron-texture-bridge) (incorporating [Spout2 / SpoutDX](https://github.com/leadedge/Spout2)) | MIT (`@napolab/texture-bridge`) and BSD-2-Clause (Spout2 / SpoutDX, Copyright (c) 2014-2024 Lynn Jarvis). Full text: `licenses/texture-bridge-LICENSE.txt` |

## Other open-source packages

The JavaScript packages and fonts bundled into the app (including React, HeroUI, React Aria, Lucide, Inter and Noto Sans SC)
and the packages the desktop app loads at runtime (the Anthropic TypeScript SDK and its dependencies, used by
the optional Shadowban check) are listed with their full license texts in `THIRD_PARTY_NOTICES.txt`. That file is generated by `npm run build`
from the packages that actually end up in the bundle, and ships in the installed app's folder.
Electron and Chromium licenses ship as `LICENSE.electron.txt` and `LICENSES.chromium.html` in the same folder.

The About → MIT packages menu includes offline full texts for each listed package.
The missing npm license files for `standardwebhooks@1.1.1` and `client-only@0.0.1`
are supplemented under `licenses/`; provenance and the absence of a publisher-supplied
copyright notice for client-only are documented in `licenses/SOURCES.md`.

## Project artwork

The maintainer confirmed on 2026-11-27 that the 19 tracked images and SVG files
listed in `docs/third-party-assets.csv` were self-created. These are project-owned
assets, not third-party stock material. This authorship declaration does not
claim ownership of third-party trademarks or other underlying rights shown in screenshots.

## Trademarks

Adobe and Lightroom are trademarks of Adobe Inc. VRChat is a trademark of VRChat Inc. X is a trademark of X Corp.
VRC Photo Atelier is an independent project. It is not affiliated with, endorsed by, or sponsored by any of these companies.

## softcam

Windows virtual camera based on [tshino/softcam](https://github.com/tshino/softcam), MIT. Full license: `licenses/softcam-LICENSE.txt`. Microsoft DirectShow BaseClasses: `licenses/softcam-baseclasses-LICENSE.txt` (MIT, Microsoft Corporation), with original copyright headers retained.
