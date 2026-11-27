"""Shared fail-closed export checks. Model artifacts must live outside this repository."""
import hashlib
import importlib.metadata
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]


def external_dir(value):
    path = Path(value).resolve()
    if path == ROOT or ROOT in path.parents:
        raise ValueError('Output must be outside the repository (never public/models or dist)')
    path.mkdir(parents=True, exist_ok=True)
    return path


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def check_checkout(path, revision):
    actual = subprocess.check_output(['git', '-C', str(path), 'rev-parse', 'HEAD'], text=True).strip()
    if actual != revision:
        raise ValueError(f'Checkout must be {revision}; got {actual}')
    if subprocess.check_output(['git', '-C', str(path), 'status', '--porcelain'], text=True).strip():
        raise ValueError('Upstream checkout must be clean')


def verify_onnx(path, classes, size, expected_output=None):
    import numpy as np
    import onnx
    import onnxruntime as ort
    onnx.checker.check_model(str(path))
    session = ort.InferenceSession(str(path), providers=['CPUExecutionProvider'])
    info = session.get_inputs()[0]
    if info.shape != [1, 3, size, size] or info.type != 'tensor(float)':
        raise ValueError(f'Unexpected input: {info.shape} {info.type}')
    # Fixed nonzero deterministic input catches more export errors than zeros.
    pixels = np.random.default_rng(120).normal(0, 1, info.shape).astype(np.float32)
    output = session.run(None, {info.name: pixels})[0]
    if output.ndim != 4 or output.shape[:2] != (1, classes) or not np.isfinite(output).all():
        raise ValueError(f'Expected finite NCHW {classes}-class logits, got {output.shape}')
    if expected_output and tuple(output.shape) != tuple(expected_output):
        raise ValueError(f'Expected {expected_output}, got {output.shape}')
    return pixels, output


def record(path, source, revision, license_label, classes, size, mean, std, **extra):
    data = dict(source=source, revision=revision, license=license_label,
                file=path.name, size=path.stat().st_size, sha256=sha256(path),
                inputShape=[1, 3, size, size], classes=classes,
                color='RGB', pixelScale=255, mean=mean, std=std,
                preferGpu=False, versions={})
    for name in ['torch', 'transformers', 'onnx', 'onnxruntime', 'onnxconverter-common',
                 'paddlepaddle', 'paddle2onnx', 'mmcv-full', 'numpy']:
        try:
            data['versions'][name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            pass
    data.update(extra)
    path.with_suffix('.json').write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
