import { version } from '../../package.json';
import type { WebGLPhotoEngine } from '../engine/WebGLEngine';
import type { DevelopParams } from '../types/editor';
import { serializeCube } from './cube';
import { getLutExclusions } from './lutCoverage';
import { toUnityStrip } from './unityStrip';
import { APP_SHORT_NAME } from '../constants/brand';

export interface LutExportOptions {
  format: 'cube' | 'unity';
  size: number;
  title: string;
}

export async function buildLutExport(
  engine: Pick<WebGLPhotoEngine, 'bakeLut'>,
  params: DevelopParams,
  { format, size, title }: LutExportOptions,
): Promise<{ fileName: string; bytes: Uint8Array; mime: string }> {
  const sizes = format === 'cube' ? [17, 33, 65] : format === 'unity' ? [16, 32] : [];
  if (!sizes.includes(size)) throw new RangeError('Unsupported LUT export format or size');
  const stem = Array.from(title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/g, '').trim())
    .slice(0, 80).join('').trimEnd() || `${APP_SHORT_NAME}_LUT`;
  const data = engine.bakeLut(params, size);
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i])) throw new Error('Baked LUT contains a non-finite value');
    data[i] = Math.max(0, Math.min(1, data[i]));
  }
  const lut = { title, size, data };

  if (format === 'cube') {
    const comments = [`${APP_SHORT_NAME} version ${version}`, `exported: ${new Date().toISOString()}`];
    const excluded = getLutExclusions(params);
    if (excluded.length) comments.push(`excluded: ${excluded.join(', ')}`);
    const bytes = new TextEncoder().encode(serializeCube(lut, { title, comments }));
    return { fileName: `${stem}.cube`, bytes, mime: 'text/plain' };
  }

  const { width, height, rgba } = toUnityStrip(lut);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not allocate Unity LUT canvas');
  ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  const png = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode Unity LUT PNG')), 'image/png');
  });
  return { fileName: `${stem}_LUT${size}.png`, bytes: new Uint8Array(await png.arrayBuffer()), mime: 'image/png' };
}
