# 可选模型导出与发布闸门

所有输出目录必须在仓库外；脚本拒绝向仓库、`public/models` 或 `dist` 写模型。以下命令在仓库根目录执行，PowerShell 示例使用 `$env:TEMP/vrcpa-model-export`。导出不等于正式发布；尚未通过的项目见 `docs/MODEL_BENCHMARK.zh-CN.md`。

## 固定来源与预处理

| ID | 固定来源 | 许可证声明 | RGB 归一化与输出 |
|---|---|---|---|
| scene-hq | [openmmlab/upernet-convnext-tiny@876ffc56b819a829448f7e81e9f8606deef6fb65](https://huggingface.co/openmmlab/upernet-convnext-tiny/tree/876ffc56b819a829448f7e81e9f8606deef6fb65) | 模型卡 MIT | 512；`(RGB/255-[.485,.456,.406])/[.229,.224,.225]`；150×128×128 logits；sky=2 |
| scene-lite | [PaddleSeg@3c4db66de1d9d59d0628ed87590b6308a2f4aa2a](https://github.com/PaddlePaddle/PaddleSeg/tree/3c4db66de1d9d59d0628ed87590b6308a2f4aa2a)（release/2.10 核实提交） | Apache-2.0 | 512；同 ImageNet；150 类 ADE20K；禁止 VIM/argmax |
| faceparse-ep | [EasyPortrait@1b3d3e508813f57f585bd8943b4af9d61268d359](https://github.com/hukenovs/easyportrait/tree/1b3d3e508813f57f585bd8943b4af9d61268d359) | README 声明 CC BY-SA 4.0 的 variant；发布前须归档[具体协议](https://github.com/hukenovs/easyportrait/blob/1b3d3e508813f57f585bd8943b4af9d61268d359/license/en_us.pdf) | 384；`(RGB-[143.55267075,132.96705975,126.94924335])/[60.2625333,60.32740275,59.30988645]`；合同8类 |

EasyPortrait 使用 FP dataset 的8类顺序（background/skin/left brow/right brow/left eye/right eye/lips/teeth），不能照搬 README 原始9类标注表。**已下载的官方 `bisenet-fp.pth` 实际 decode head 为19通道，验证器拒绝它**。不能依据 metadata 的8个类名截断19通道、随机重建8通道头或忽略加载错误。所有 EasyPortrait SegFormer、CelebAMask-HQ、LaPa 权重均不在本工具接受范围内。配置只构建 BiSeNetV2，严格加载 state_dict。

## HQ：已实跑版本与命令

本机隔离环境实际使用 Python 3.13.11、torch 2.10.0+cu128、numpy 2.3.5、transformers 4.49.0、onnx 1.18.0、onnxruntime 1.22.0、onnxconverter-common 1.15.0。`onnx==1.17.0` 在本机没有 cp313 wheel，源码构建已终止；请使用下面实际验证的1.18.0。

```powershell
$venv = Join-Path $env:TEMP 'vrcpa-export-py313'
python -m venv --system-site-packages $venv
$python = Join-Path $venv 'Scripts/python.exe'
& $python -m pip install --only-binary=:all: transformers==4.49.0 onnx==1.18.0 onnxruntime==1.22.0 onnxconverter-common==1.15.0
# 本机继承已有以下版本；全新环境可固定安装：
& $python -m pip install torch==2.10.0 --index-url https://download.pytorch.org/whl/cu128
& $python -m pip install numpy==2.3.5
& $python scripts/model-export/export-upernet-convnext-tiny.py --output-dir "$env:TEMP/vrcpa-model-export/hq"
```

产出 `scene-hq-fp32.onnx`、`scene-hq-fp16.onnx` 及同名 `.json`，记录精确字节数、SHA-256、工具版本、输入/输出和数值误差；不自动开启 GPU。FP16 保持 float32 输入/输出。

HF 的完整 `forward()` 会把 decode logits 上采样到512。本脚本直接使用 `backbone(...).feature_maps` 与 `decode_head` 导出原生128，不进行额外下采样。原生 AdaptiveAvgPool 的16→3/6不支持直接 ONNX 导出，因此按 PyTorch floor/ceil 分箱用固定 Slice/ReduceMean 等价实现；导出后与**替换前** PyTorch decode 输出做数值比对。FP16 转换器1.15的显式 Cast 类型信息冲突按转换后 value_info 对齐，所有导出均经过 ONNX checker 与 Python ORT 真正加载和推理验证。

## PP-MobileSeg：需要独立 Python 3.10 环境

本机 Python3.13 可用的 Paddle 为3.x，不能直接套用2.6静态图导出命令；尚未完成此环境复现。以下为固定候选工具版本与待验证命令，不能称为已通过。使用独立 Python3.10、paddlepaddle2.6.2、paddle2onnx1.3.1、numpy1.26.4、onnx1.16.2、onnxruntime1.22.0。官方配置/权重明确为 Base ADE20K 150 类，ImageNet 归一化；上游性能表是手机 PaddleLite，不能当作 ORT-Web 数据。

```powershell
# 在 Python3.10 隔离环境中（不要使用本机3.13 HQ环境）
python -m pip install paddlepaddle==2.6.2 paddle2onnx==1.3.1 numpy==1.26.4 onnx==1.16.2 onnxruntime==1.22.0
git clone https://github.com/PaddlePaddle/PaddleSeg "$env:TEMP/PaddleSeg-export"
git -C "$env:TEMP/PaddleSeg-export" checkout 3c4db66de1d9d59d0628ed87590b6308a2f4aa2a
python -m pip install -r "$env:TEMP/PaddleSeg-export/requirements.txt"
python -m pip install -e "$env:TEMP/PaddleSeg-export"
Invoke-WebRequest https://bj.bcebos.com/paddleseg/dygraph/ade20k/pp_mobileseg_base/model.pdparams -OutFile "$env:TEMP/vrcpa-model-export/pp-mobileseg-base.pdparams"
python scripts/model-export/export-pp-mobileseg-base.py --paddleseg "$env:TEMP/PaddleSeg-export" --weights "$env:TEMP/vrcpa-model-export/pp-mobileseg-base.pdparams" --output-dir "$env:TEMP/vrcpa-model-export/lite"
```

已下载官方权重：24,052,927字节，SHA-256 `e005358dcb4f41b7068411cfe9799f5e93fbea09f581db10d9fb8bda37edb886`，脚本默认严格校验。官方原 URL 本身不是不可变地址，因此发布时必须将核验字节固定托管，不能仅写此URL。

脚本检查 checkout 固定且干净，保留 `upsample: intepolate`，调用 `--output_op none`，通过安装于当前解释器目录的 `paddle2onnx` CLI 转换。VIM输出类别图，不能用于本项目 softmax 合并概率蒙版。源框架与 ONNX 的真实图概率比对仍是发布闸门。

## EasyPortrait：可独立复现失败的8类检查

```powershell
Invoke-WebRequest https://rndml-team-cv.obs.ru-moscow-1.hc.sbercloud.ru/datasets/easyportrait/experiments/models/bisenet-fp.pth -OutFile "$env:TEMP/vrcpa-model-export/bisenet-fp.pth"
python scripts/model-export/verify-easyportrait-bisenetv2.py --weights "$env:TEMP/vrcpa-model-export/bisenet-fp.pth" --verify-checkpoint-only
```

预期当前官方文件**退出1**：`Published weight must contain an 8-class decode head; got (19, 1024, 1, 1)`。实际文件177,881,173字节，SHA-256 `25187d0a8c0822af58df0f259ef09e6adceb323ba4ac7ee08236a226c92ee881`。仅读取 Tensor 与明确允许的 NumPy scalar/dtype，保持 `weights_only=True`；不需要先安装 mmcv。

未来获得经过上游解释、正确8类的权重后，导出入口是：

```powershell
git clone https://github.com/hukenovs/easyportrait "$env:TEMP/easyportrait-export"
git -C "$env:TEMP/easyportrait-export" checkout 1b3d3e508813f57f585bd8943b4af9d61268d359
# 上游checkpoint环境记录Python3.10.12 / torch1.13.1 / mmcv1.7.1 / mmseg0.30；
# 本验证器需提供torch>=2.6的weights_only安全读取能力，兼容环境尚未完成复现。
python scripts/model-export/verify-easyportrait-bisenetv2.py --easyportrait "$env:TEMP/easyportrait-export" --weights <已核实8类的文件> --weights-sha256 <核实值> --output-dir "$env:TEMP/vrcpa-model-export/ep"
```

## ORT-Web 1.22基准

```powershell
node scripts/bench-models.cjs --self-test
node scripts/bench-models.cjs --model "$env:TEMP/vrcpa-model-export/hq/scene-hq-fp32.onnx" --spec "$env:TEMP/vrcpa-model-export/hq/scene-hq-fp32.json" --report "$env:TEMP/vrcpa-model-export/hq/bench-fp32.json" --runs 5 --threads 4
```

工具启动本项目自己的隐藏 Electron renderer，本地服务仅绑定127.0.0.1，用 COOP/COEP 开启 WASM 线程隔离，不改任何 VRChat 客户端或启动项。报告分别记录 session 创建时间、1次预热后的每次推理/读回时间、完整输出shape、最大绝对误差、argmax一致率、50ms采样 renderer working set峰值和增量；浏览器没有可靠显存计数，明确输出 `gpuMemoryPeakBytes: null`。计时不含输入 resize/normalize。CPU和GPU先后运行，输出 shape 与有限值均严格核验。推理报错时报告错误并退出1。

未传 `--images` 时仅使用固定 sin 合成张量，报告 `syntheticInputOnly:true`，不得推断图片质量。真实图需 `--images <JSON>`，每项 `{ "path": "绝对路径", "rights": "拥有合法使用权的依据", "category": "sky/bloom/indoor/glass/vegetation/water/building/bangs/anime-eyes/teeth/glasses" }`。只读用户合法离线图片，canvas按配置尺寸归一化；不得从客户端抓取。报告不自动开启 `preferGpu`，须结合全部真实素材核验；当前FP16在WebGPU已测得严重错误。

通过全部发布闸门后，选定候选**原字节重命名**为 Worker 契约文件：`pp-mobileseg-base.onnx`、`upernet-convnext-tiny.onnx`、`easyportrait-bisenetv2.onnx`；哈希不随改名改变。再上传固定 Release 或固定 HF commit，实际重新下载校验，最后在123整合后写清册。当前没有合格三模型清册或正式托管URL，不可填虚构值。

