"""Verify/export only the EasyPortrait BiSeNet-V2 FP architecture and 8-class weights."""
import argparse
import ast
from pathlib import Path
import sys
from common import check_checkout, external_dir, record, sha256, verify_onnx

REVISION = '1b3d3e508813f57f585bd8943b4af9d61268d359'
CLASSES = ('background', 'skin', 'left brow', 'right brow', 'left eye', 'right eye', 'lips', 'teeth')
MEAN = [143.55267075 / 255, 132.96705975 / 255, 126.94924335 / 255]
STD = [60.2625333 / 255, 60.32740275 / 255, 59.30988645 / 255]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--easyportrait', type=Path)
    parser.add_argument('--weights', required=True, type=Path)
    parser.add_argument('--weights-sha256', default='25187d0a8c0822af58df0f259ef09e6adceb323ba4ac7ee08236a226c92ee881')
    parser.add_argument('--output-dir')
    parser.add_argument('--verify-checkpoint-only', action='store_true')
    args = parser.parse_args()
    if sha256(args.weights) != args.weights_sha256.lower():
        raise ValueError('Weight SHA-256 mismatch')
    import numpy as np
    import torch
    # Legacy MMCV checkpoint metadata contains only these NumPy scalar types.
    # Keep weights_only=True; never unpickle arbitrary checkpoint globals.
    with torch.serialization.safe_globals([(np.core.multiarray.scalar, 'numpy.core.multiarray.scalar'),
                                          np.dtype, type(np.dtype('float64'))]):
        checkpoint = torch.load(args.weights, map_location='cpu', weights_only=True)
    state = checkpoint.get('state_dict', checkpoint)
    head = state.get('decode_head.conv_seg.weight')
    if head is None or head.shape[0] != 8:
        raise ValueError(f'Published weight must contain an 8-class decode head; got {None if head is None else tuple(head.shape)}')
    if args.verify_checkpoint_only:
        print('Checkpoint contains an 8-class head; semantic/ONNX checks still required')
        return
    if not args.easyportrait or not args.output_dir:
        parser.error('--easyportrait and --output-dir are required for export')
    args.easyportrait = args.easyportrait.resolve()
    check_checkout(args.easyportrait, REVISION)
    output_dir = external_dir(args.output_dir)
    source = args.easyportrait / 'pipelines'
    tree = ast.parse((source / 'mmseg/datasets/easy_portrait_face_parsing.py').read_text())
    dataset = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'EasyPortraitFPDataset')
    assignment = next(node for node in dataset.body if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'CLASSES' for t in node.targets))
    if ast.literal_eval(assignment.value) != CLASSES:
        raise ValueError('Unexpected FP dataset label mapping')
    sys.path.insert(0, str(source))
    from mmcv import Config
    from mmseg.apis import init_segmentor
    config = Config.fromfile(str(source / 'local_configs/easyportrait_experiments_v2/bisenet-fp/bisenetv2-fp.py'))
    if config.model.backbone.type != 'BiSeNetV2':
        raise ValueError('Only BiSeNetV2 is permitted')
    # Published config currently says 19; inspect the actual checkpoint, never silently
    # accept partial load of a randomly initialized 8-class head.
    config.model.decode_head.num_classes = 8
    model = init_segmentor(config, checkpoint=None, device='cpu').eval()
    model.load_state_dict(state, strict=True)

    class Logits(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.model = model

        def forward(self, pixels):
            return self.model.encode_decode(pixels, [{'img_shape': (384, 384, 3),
                'ori_shape': (384, 384, 3), 'pad_shape': (384, 384, 3)}])

    wrapper = Logits().eval()
    target = output_dir / 'faceparse-ep.onnx'
    torch.onnx.export(wrapper, torch.zeros(1, 3, 384, 384), str(target),
                      input_names=['pixel_values'], output_names=['logits'], opset_version=17,
                      dynamo=False)
    pixels, output = verify_onnx(target, 8, 384)
    with torch.inference_mode():
        reference = wrapper(torch.from_numpy(pixels)).numpy()
    np.testing.assert_allclose(output, reference, rtol=2e-3, atol=2e-3)
    record(target, 'hukenovs/easyportrait', REVISION, 'CC BY-SA 4.0', 8, 384,
           MEAN, STD, labels=CLASSES, weightsSha256=args.weights_sha256,
           outputShape=list(output.shape), precision='fp32')
    print(f'Verified {target}; crop-vs-full-portrait quality still requires offline evaluation')


if __name__ == '__main__':
    main()
