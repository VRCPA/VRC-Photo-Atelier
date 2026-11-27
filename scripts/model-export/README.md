# 可选模型导出与验证

脚本用于导出 ONNX 候选文件并验证输入输出契约，所有输出必须放在仓库外。以下 PowerShell 命令在仓库根目录执行。已发布模型的固定下载地址、大小与哈希以 [模型清单](../../electron/optional-models.json)为准；许可来源见 [licenses/SOURCES.md](../../licenses/SOURCES.md)。导出成功不代表通过数值、画质或发布验证。

下载权重前创建输出目录：`New-Item -ItemType Directory -Force "$env:TEMP/vrcpa-model-export" | Out-Null`。

## 固定来源与预处理

| ID | 固定来源 | 许可证声明 | RGB 归一化与输出 |
|---|---|---|---|
| scene-hq | [openmmlab/upernet-convnext-tiny@876ffc56b819a829448f7e81e9f8606deef6fb65](https://huggingface.co/openmmlab/upernet-convnext-tiny/tree/876ffc56b819a829448f7e81e9f8606deef6fb65) | 模型卡 MIT | 512；`(RGB/255-[.485,.456,.406])/[.229,.224,.225]`；150×128×128 logits；sky=2 |
| scene-lite | [PaddleSeg@3c4db66de1d9d59d0628ed87590b6308a2f4aa2a](https://github.com/PaddlePaddle/PaddleSeg/tree/3c4db66de1d9d59d0628ed87590b6308a2f4aa2a) | Apache-2.0 | 512；同 ImageNet；150 类 ADE20K；禁止 VIM/argmax |
| faceparse-ep（未启用） | [EasyPortrait@1b3d3e508813f57f585bd8943b4af9d61268d359](https://github.com/hukenovs/easyportrait/tree/1b3d3e508813f57f585bd8943b4af9d61268d359) | README 声明 CC BY-SA 4.0 的 variant；发布前须审查[具体协议](https://github.com/hukenovs/easyportrait/blob/1b3d3e508813f57f585bd8943b4af9d61268d359/license/en_us.pdf) | 384；`(RGB-[143.55267075,132.96705975,126.94924335])/[60.2625333,60.32740275,59.30988645]`；要求 8 类 |

EasyPortrait 仅接受 BiSeNetV2 与 FP dataset 的 8 类顺序（background/skin/left brow/right brow/left eye/right eye/lips/teeth），并严格加载 `state_dict`。禁止截断输出通道、随机重建分类头或忽略加载错误；SegFormer、CelebAMask-HQ、LaPa 权重不适用。

## UPerNet + ConvNeXt-Tiny

以下环境示例使用 Python 3.13。导出记录会保存依赖版本，复现时应与目标产物的记录对照。

```powershell
$venv = Join-Path $env:TEMP 'vrcpa-export-py313'
py -3.13 -m venv $venv
$python = Join-Path $venv 'Scripts/python.exe'
& $python -m pip install --only-binary=:all: transformers==4.49.0 onnx==1.18.0 onnxruntime==1.22.0 onnxconverter-common==1.15.0
& $python -m pip install torch==2.10.0 --index-url https://download.pytorch.org/whl/cu128
& $python -m pip install numpy==2.3.5
& $python scripts/model-export/export-upernet-convnext-tiny.py --output-dir "$env:TEMP/vrcpa-model-export/hq"
```

产出 `scene-hq-fp32.onnx`、`scene-hq-fp16.onnx` 及同名 `.json`，记录精确字节数、SHA-256、工具版本、输入/输出和数值误差；不自动开启 GPU。FP16 保持 float32 输入/输出。

脚本导出原生 128×128 decode logits，避免 `forward()` 的 512×512 上采样。AdaptiveAvgPool 用等价的固定 Slice/ReduceMean 表达，并与替换前的 PyTorch 输出比对。FP16 转换时对齐 Cast 类型；两个产物均执行 ONNX checker 和 Python ORT 推理检查。

## PP-MobileSeg：需要独立 Python 3.10 环境

该入口依赖 Paddle 2.6 静态图格式，需使用独立 Python 3.10 环境。以下为候选依赖组合，需在目标平台验证；不要与 HQ 环境混用。

```powershell
# 在独立 Python 3.10 环境中执行
python -m pip install paddlepaddle==2.6.2 paddle2onnx==1.3.1 numpy==1.26.4 onnx==1.16.2 onnxruntime==1.22.0
git clone https://github.com/PaddlePaddle/PaddleSeg "$env:TEMP/PaddleSeg-export"
git -C "$env:TEMP/PaddleSeg-export" checkout 3c4db66de1d9d59d0628ed87590b6308a2f4aa2a
python -m pip install -r "$env:TEMP/PaddleSeg-export/requirements.txt"
python -m pip install -e "$env:TEMP/PaddleSeg-export"
Invoke-WebRequest https://bj.bcebos.com/paddleseg/dygraph/ade20k/pp_mobileseg_base/model.pdparams -OutFile "$env:TEMP/vrcpa-model-export/pp-mobileseg-base.pdparams"
python scripts/model-export/export-pp-mobileseg-base.py --paddleseg "$env:TEMP/PaddleSeg-export" --weights "$env:TEMP/vrcpa-model-export/pp-mobileseg-base.pdparams" --output-dir "$env:TEMP/vrcpa-model-export/lite"
```

输入权重应为 24,052,927 字节，SHA-256 `e005358dcb4f41b7068411cfe9799f5e93fbea09f581db10d9fb8bda37edb886`，脚本默认严格校验。上游下载地址可变，发布产物必须固定托管版本并记录哈希。

脚本要求固定且干净的 checkout，保留 `upsample: intepolate` 并使用 `--output_op none`，由当前解释器环境中的 `paddle2onnx` 转换。VIM/argmax 类别图不满足概率蒙版契约；发布前还需对比源框架与 ONNX 的真实图概率输出。上游 PaddleLite 性能数据不能替代 ORT-Web 测量。

## EasyPortrait 权重检查（未启用）

```powershell
Invoke-WebRequest https://rndml-team-cv.obs.ru-moscow-1.hc.sbercloud.ru/datasets/easyportrait/experiments/models/bisenet-fp.pth -OutFile "$env:TEMP/vrcpa-model-export/bisenet-fp.pth"
python scripts/model-export/verify-easyportrait-bisenetv2.py --weights "$env:TEMP/vrcpa-model-export/bisenet-fp.pth" --verify-checkpoint-only
```

验证器默认哈希对应的官方文件为 177,881,173 字节，SHA-256 `25187d0a8c0822af58df0f259ef09e6adceb323ba4ac7ee08236a226c92ee881`。该文件的分类头为 `(19, 1024, 1, 1)`，不符合 8 类契约，检查应以退出码 1 拒绝。检查仅需支持 `weights_only=True` 的 PyTorch 与 NumPy，无需 mmcv。

对来源和类别映射均已核实的 8 类权重，可使用以下导出入口。完整导出依赖兼容的 MMCV/MMSeg 环境与支持 `weights_only=True` 的 PyTorch；此组合仍需验证。

```powershell
git clone https://github.com/hukenovs/easyportrait "$env:TEMP/easyportrait-export"
git -C "$env:TEMP/easyportrait-export" checkout 1b3d3e508813f57f585bd8943b4af9d61268d359
python scripts/model-export/verify-easyportrait-bisenetv2.py --easyportrait "$env:TEMP/easyportrait-export" --weights <已核实8类的文件> --weights-sha256 <核实值> --output-dir "$env:TEMP/vrcpa-model-export/ep"
```

## ORT-Web 1.22基准

```powershell
node scripts/bench-models.cjs --self-test
node scripts/bench-models.cjs --model "$env:TEMP/vrcpa-model-export/hq/scene-hq-fp32.onnx" --spec "$env:TEMP/vrcpa-model-export/hq/scene-hq-fp32.json" --report "$env:TEMP/vrcpa-model-export/hq/bench-fp32.json" --runs 5 --threads 4
```

基准工具使用本项目的独立 Electron renderer，服务仅绑定 `127.0.0.1`，不连接 VRChat 客户端。报告包括 session 创建、预热后推理/读回耗时、输出 shape、数值误差、argmax 一致率与 renderer 工作集；不包含输入预处理耗时，显存峰值不可测时为 `null`。CPU/GPU 顺序运行，输出非法或推理失败时退出码为 1。

未传 `--images` 时仅测固定合成张量，`syntheticInputOnly:true` 不能作为画质依据。真实图输入格式为 `--images <JSON>`，每项包含 `path`、`rights`（合法使用依据）和 `category`；仅使用合法离线图片。FP16 候选存在 WebGPU 数值不一致问题，必须单独验证，不能沿用 FP32 结果或仅凭导出成功启用 `preferGpu`。

发布前验证源框架/ONNX 与 CPU/GPU 数值一致性、真实素材画质及许可。场景模型的运行时文件名为 `pp-mobileseg-base.onnx` 与 `upernet-convnext-tiny.onnx`；上传到固定 Release 或 HF commit 后重新下载校验，并更新模型清单及许可说明。EasyPortrait 在满足 8 类契约和许可要求前保持未启用。

