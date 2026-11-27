"""Export pinned PaddleSeg Base ADE20K logits, explicitly disabling VIM/argmax."""
import argparse
import subprocess
import sys
from pathlib import Path
from common import check_checkout, external_dir, record, sha256, verify_onnx

REVISION = '3c4db66de1d9d59d0628ed87590b6308a2f4aa2a'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--paddleseg', required=True, type=Path)
    parser.add_argument('--weights', required=True, type=Path)
    parser.add_argument('--weights-sha256', default='e005358dcb4f41b7068411cfe9799f5e93fbea09f581db10d9fb8bda37edb886')
    parser.add_argument('--output-dir', required=True)
    args = parser.parse_args()
    args.paddleseg = args.paddleseg.resolve()
    args.weights = args.weights.resolve()
    check_checkout(args.paddleseg, REVISION)
    if sha256(args.weights) != args.weights_sha256.lower():
        raise ValueError('Weight SHA-256 mismatch')
    output_dir = external_dir(args.output_dir)
    config = args.paddleseg / 'configs/pp_mobileseg/pp_mobileseg_base_ade20k_512x512_80k.yml'
    # The pinned config already uses interpolate and ImageNet normalization.
    if 'upsample: intepolate' not in config.read_text(encoding='utf-8'):
        raise ValueError('VIM is not compatible with probability masks')
    subprocess.run([sys.executable, str(args.paddleseg / 'tools/export.py'),
                    '--config', str(config), '--model_path', str(args.weights),
                    '--save_dir', str(output_dir / 'paddle'), '--input_shape', '1', '3', '512', '512',
                    '--output_op', 'none'], cwd=args.paddleseg, check=True)
    target = output_dir / 'scene-lite-fp32.onnx'
    cli = Path(sys.executable).parent / ('paddle2onnx.exe' if sys.platform == 'win32' else 'paddle2onnx')
    if not cli.exists():
        raise RuntimeError(f'Install paddle2onnx==1.3.1 in this interpreter environment; CLI missing: {cli}')
    subprocess.run([str(cli), '--model_dir', str(output_dir / 'paddle'),
                    '--model_filename', 'model.pdmodel', '--params_filename', 'model.pdiparams',
                    '--save_file', str(target), '--opset_version', '17', '--enable_onnx_checker', 'True'], check=True)
    _, logits = verify_onnx(target, 150, 512)
    record(target, 'PaddlePaddle/PaddleSeg', REVISION, 'Apache-2.0', 150, 512,
           [.485, .456, .406], [.229, .224, .225], precision='fp32',
           weightsSha256=args.weights_sha256, outputShape=list(logits.shape), skyClass=2)
    print(f'Exported {target}; WebGPU parity and source-vs-ONNX parity remain release gates')


if __name__ == '__main__':
    main()
