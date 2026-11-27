"""Export the pinned MIT UperNet checkpoint; no remote model code is executed."""
import argparse
from common import external_dir, record, verify_onnx

REVISION = '876ffc56b819a829448f7e81e9f8606deef6fb65'
SOURCE = 'openmmlab/upernet-convnext-tiny'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output-dir', required=True)
    args = parser.parse_args()
    output_dir = external_dir(args.output_dir)
    import numpy as np
    import torch
    import onnx
    from onnxconverter_common import float16
    from transformers import UperNetForSemanticSegmentation
    model = UperNetForSemanticSegmentation.from_pretrained(
        SOURCE, revision=REVISION, use_safetensors=True).cpu().eval()
    if model.config.num_labels != 150 or 'sky' not in model.config.id2label[2].lower():
        raise ValueError('ADE20K class 2 must be sky')

    class Logits(torch.nn.Module):
        def __init__(self):
            super().__init__()
            self.model = model

        def forward(self, pixels):
            # HF forward upsamples to 512; export native 128x128 decode logits.
            return self.model.decode_head(self.model.backbone(pixel_values=pixels).feature_maps)

    wrapper = Logits().eval()
    pixels = np.random.default_rng(120).normal(0, 1, (1, 3, 512, 512)).astype(np.float32)
    with torch.inference_mode():
        reference = wrapper(torch.from_numpy(pixels)).numpy()

    class StaticAdaptivePool(torch.nn.Module):
        """Exact PyTorch adaptive bins for fixed input; ONNX supports Slice/ReduceMean.

        UperNet's 16->3 and 16->6 pooling cannot use ONNX AveragePool directly.
        This implements floor(start)/ceil(end), including overlapping edge bins.
        """
        def __init__(self, size):
            super().__init__()
            self.size = (size, size) if isinstance(size, int) else size

        def forward(self, x):
            h, w = int(x.shape[2]), int(x.shape[3])
            oh, ow = self.size
            rows = []
            for y in range(oh):
                cols = []
                for z in range(ow):
                    patch = x[:, :, y*h//oh:((y+1)*h+oh-1)//oh,
                              z*w//ow:((z+1)*w+ow-1)//ow]
                    cols.append(patch.mean(dim=(2, 3), keepdim=True))
                rows.append(torch.cat(cols, dim=3))
            return torch.cat(rows, dim=2)

    def replace_pools(module):
        for name, child in module.named_children():
            if isinstance(child, torch.nn.AdaptiveAvgPool2d):
                replacement = StaticAdaptivePool(child.output_size)
                setattr(module, name, replacement)
                # Transformers 4.49 keeps an additional ordinary Python list;
                # replacing the registered module alone leaves forward unchanged.
                if isinstance(getattr(module, 'layers', None), list):
                    module.layers = [replacement if layer is child else layer for layer in module.layers]
            else:
                replace_pools(child)

    replace_pools(wrapper)
    fp32 = output_dir / 'scene-hq-fp32.onnx'
    torch.onnx.export(wrapper, torch.zeros(1, 3, 512, 512), str(fp32),
                      input_names=['pixel_values'], output_names=['logits'],
                      opset_version=17, do_constant_folding=True, dynamo=False)
    pixels, cpu = verify_onnx(fp32, 150, 512, [1, 150, 128, 128])
    np.testing.assert_allclose(cpu, reference, rtol=2e-3, atol=2e-3)
    kwargs = dict(source=SOURCE, revision=REVISION, license_label='MIT', classes=150,
                  size=512, mean=[.485, .456, .406], std=[.229, .224, .225],
                  outputShape=list(cpu.shape), skyClass=2)
    record(fp32, **kwargs, precision='fp32', referenceMaxAbsError=float(np.max(np.abs(cpu-reference))))
    fp16 = output_dir / 'scene-hq-fp16.onnx'
    converted = float16.convert_float_to_float16(onnx.load(str(fp32)), keep_io_types=True)
    # 1.15 leaves explicit torch LayerNorm fp32 Cast attributes unchanged while
    # converting their value_info to fp16. Keep public IO fp32, fix internal Casts.
    types = {item.name: item.type.tensor_type.elem_type for item in
             list(converted.graph.value_info) + list(converted.graph.input) + list(converted.graph.output)}
    for node in converted.graph.node:
        if node.op_type == 'Cast' and node.output[0] in types:
            for attribute in node.attribute:
                if attribute.name == 'to' and attribute.i == onnx.TensorProto.FLOAT:
                    attribute.i = types[node.output[0]]
    onnx.save(converted, str(fp16))
    _, half = verify_onnx(fp16, 150, 512, [1, 150, 128, 128])
    record(fp16, **kwargs, precision='fp16', fp32MaxAbsError=float(np.max(np.abs(cpu-half))))
    print(f'Exported {fp32} and {fp16}; WebGPU parity still required before publication')


if __name__ == '__main__':
    main()
