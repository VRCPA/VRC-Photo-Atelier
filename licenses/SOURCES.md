# License provenance

## standardwebhooks 1.1.1

The npm registry's `gitHead` is `b4d2c14fc5b4ccff3ff271e3b087dff812254c59`.
`standardwebhooks-1.1.1-MIT.txt` is an unchanged copy of
<https://raw.githubusercontent.com/standard-webhooks/standard-webhooks/b4d2c14fc5b4ccff3ff271e3b087dff812254c59/libraries/LICENSE>.
The libraries use MIT; the repository root's specification license is separate.

## client-only 0.0.1

<https://registry.npmjs.org/client-only/0.0.1> declares MIT. The published tarball
contains `package.json`, an empty `index.js`, and `error.js`; it contains no
license file or copyright statement, and registry metadata has no `gitHead`.
`client-only-0.0.1-MIT.txt` reproduces the standard MIT terms from
<https://spdx.org/licenses/MIT.html>, with an explicit provenance note.
It does not invent a copyright holder or claim to be an original notice
from the publisher. Publisher clarification would close this residual
attribution uncertainty; a package's maintainer is not necessarily its copyright holder.

## Package-supplied notices

The build preserves all matching license and notice files from installed
packages, including `@anthropic-ai/sdk`'s `LICENSE` and `LICENSE-MIT`.
Missing documents for collected packages fail the build. Exact-version
fallbacks must be reviewed when upgrading a package.

## Bundled MediaPipe weights

Checked 2026-11-27. These two files are restored by `scripts/assets.manifest.json`.
Their license evidence is the model cards below. It is separate from the
`@mediapipe/tasks-vision@0.10.21` runtime, which is Apache-2.0
(`licenses/Apache-2.0.txt`). The model cards do not include a separate NOTICE file.
The task documentation's page-footer license is not the weight license.

### face_landmarker.task

- Version: float16, bucket path version `1`.
- Download: <https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task>
- Size: 3,758,596 bytes. SHA-256: `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` (from `scripts/assets.manifest.json`).
- Task page: <https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker> (same document as <https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker>). On 2026-11-27 that page's "Model card" link pointed at <https://huggingface.co/litert-community/MediaPipe-FaceLandmarker>. The commit read that day, `cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1`, records this same size and SHA-256.
- Model cards, fetched from Google storage and hashed locally:
  - BlazeFace short range: <https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20(Short%20Range).pdf> — SHA-256 `cd335c06fc0de7807cd815a0777a697932598bcdb28fa98adaaabf847485f758`. Text: "LICENSED UNDER Apache License, Version 2.0". Out of scope includes any form of surveillance or identity recognition.
  - Face Mesh V2: <https://storage.googleapis.com/mediapipe-assets/Model%20Card%20MediaPipe%20Face%20Mesh%20V2.pdf> — SHA-256 `c6add060f4ebfb37b2690136b6c711c7e5fcb7038baa2649ae3338b83979565a`. Text: "LICENSED UNDER Apache License, Version 2.0". Output described as 478 3D landmarks. Limitations cover selfie capture, pose, and visibility.
  - Blendshape V2: <https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Blendshape%20V2.pdf> — SHA-256 `c8e9cf60a39998f4b341740623917590e050d1c97004e2de4568d84e026445ae`. Text: "LICENSED UNDER Apache License, Version 2.0". Authors include Ivan Grishchenko, Google. Model date November 11, 2022. Intended use is AR entertainment; limitations follow the Face Mesh card.

### selfie_multiclass_256x256.tflite

- Version: float32, bucket path version `1`.
- Download: <https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite>
- Size: 16,371,837 bytes. SHA-256: `c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0` (from `scripts/assets.manifest.json`).
- Task page: <https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter>. On 2026-11-27 the SelfieMulticlass "Model card" link pointed at <https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass>. The commit read that day, `c7b7e9e0f1e73c10a12114379077b5257e60c25c`, records this same size and SHA-256.
- Model card, fetched from Google storage and hashed locally: <https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf> — SHA-256 `59372fce0666d4c75b3877540fa77f80ac4b2a0f75e914711417f85fc490a9e6`. Author Adel Ahmadyan, Google. Model date May 10, 2023. Text: "LICENSED UNDER Apache License, Version 2.0". Out of scope includes life-critical decisions, applications that require pixel-perfect masks, and any form of surveillance or identity recognition.

## Enabled optional scene models

Catalog entries are `scene-lite` and `scene-hq` in `electron/optional-models.json`.
Export commands and measured bytes are in `scripts/model-export/README.md` and
`docs/MODEL_BENCHMARK.zh-CN.md`.

### PP-MobileSeg-Base (`scene-lite`)

- Owner: "Copyright (c) 2020 PaddlePaddle Authors" in `paddleseg/__init__.py` at the pinned PaddleSeg commit. The Apache license file at that commit does not name another copyright holder.
- License: Apache-2.0. Upstream text: <https://github.com/PaddlePaddle/PaddleSeg/blob/3c4db66de1d9d59d0628ed87590b6308a2f4aa2a/LICENSE>. Export text: <https://huggingface.co/srom5/pp-mobileseg-base-ade20k-onnx/blob/3d2263fef56e6e9ad46292c76df5bde354ff9261/LICENSE>.
- Upstream repository: <https://github.com/PaddlePaddle/PaddleSeg/tree/3c4db66de1d9d59d0628ed87590b6308a2f4aa2a> (`release/2.10` in the export notes).
- Published weights: <https://huggingface.co/srom5/pp-mobileseg-base-ade20k-onnx/tree/3d2263fef56e6e9ad46292c76df5bde354ff9261>. File `pp-mobileseg-base.onnx`, 24,139,151 bytes, SHA-256 `7ce5e6dd5ca4496bab5b995dc14b6c5218d48f75c0abbb5c90093473614c033f`.
- Upstream checkpoint recorded by the export README: `model.pdparams`, 24,052,927 bytes, SHA-256 `e005358dcb4f41b7068411cfe9799f5e93fbea09f581db10d9fb8bda37edb886`.
- The pinned export README states the ONNX file is a format conversion (`paddle2onnx`, opset 17) and records the numerical comparison against Paddle dygraph.

### UPerNet + ConvNeXt-Tiny (`scene-hq`)

- Owner, from the license file shipped with the export: "Copyright (c) Meta Platforms, Inc. and affiliates" and "Copyright (c) OpenMMLab".
- License: MIT. Export text: <https://huggingface.co/srom5/upernet-convnext-tiny-ade20k-onnx/blob/816f06ba45c465de97342e5e5832d62d82fc4f38/LICENSE>.
- Upstream weights: <https://huggingface.co/openmmlab/upernet-convnext-tiny/tree/876ffc56b819a829448f7e81e9f8606deef6fb65>. That commit's model card sets `license: mit` and says the Hugging Face team wrote the card.
- Published weights: <https://huggingface.co/srom5/upernet-convnext-tiny-ade20k-onnx/tree/816f06ba45c465de97342e5e5832d62d82fc4f38>. File `upernet-convnext-tiny.onnx`, 237,482,685 bytes, SHA-256 `43a455772b3603afafc5d909cd9c178fadc863f2edad6ddc0ffb9d6f92cf76ca`.
- The pinned export README names <https://github.com/facebookresearch/ConvNeXt> as the backbone repository and describes the ONNX file as a format conversion of the unmodified weights, including the fixed AdaptiveAvgPool replacement.

### ADE20K dataset terms

Both models were trained on ADE20K. The dataset README at
`df5ee67bfe143f3e0cbd5d3929aeeb817a256cbc` says use follows separate terms:
<https://github.com/CSAILVision/ADE20K/blob/df5ee67bfe143f3e0cbd5d3929aeeb817a256cbc/README.md>
links to <https://ade20k.csail.mit.edu/terms>. On 2026-11-27 that terms page
failed with a dropped connection, so the clause text is not copied here.
Apache-2.0 and MIT above are the model publishers' licenses for the code and
exported weights.

## EasyPortrait BiSeNet-V2 (not enabled)

Not an entry in `electron/optional-models.json`, and not listed as an enabled
model in `THIRD_PARTY_NOTICES.md`. `licenses/CC-BY-SA-4.0.txt` was not added.

`scripts/model-export/README.md` pins the code at
<https://github.com/hukenovs/easyportrait/tree/1b3d3e508813f57f585bd8943b4af9d61268d359>
and records that the README there states a CC BY-SA 4.0 variant, with the
license PDF at
<https://github.com/hukenovs/easyportrait/blob/1b3d3e508813f57f585bd8943b4af9d61268d359/license/en_us.pdf>.
The official `bisenet-fp.pth` checked in that export is 177,881,173 bytes,
SHA-256 `25187d0a8c0822af58df0f259ef09e6adceb323ba4ac7ee08236a226c92ee881`.
The verifier rejected it because the decode head is `(19, 1024, 1, 1)` rather
than the required 8-class head. See `docs/MODEL_BENCHMARK.zh-CN.md`. The
SegFormer variant of EasyPortrait was not accepted by the export tool.
