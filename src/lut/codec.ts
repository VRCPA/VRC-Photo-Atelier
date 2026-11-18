import { CubeParsed, LutAssetPayload, LutData } from './types';

function clamp01(v: number): number {
  if (v <= 0 || Number.isNaN(v)) return 0;
  if (v >= 1) return 1;
  return v;
}

export function sampleLut(
  lut: LutData,
  r: number,
  g: number,
  b: number,
): [number, number, number] {
  const n = lut.size;
  const maxIdx = n - 1;
  const data = lut.data;

  const x = clamp01(r) * maxIdx;
  const y = clamp01(g) * maxIdx;
  const z = clamp01(b) * maxIdx;

  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const z0 = Math.floor(z);
  const x1 = x0 < maxIdx ? x0 + 1 : maxIdx;
  const y1 = y0 < maxIdx ? y0 + 1 : maxIdx;
  const z1 = z0 < maxIdx ? z0 + 1 : maxIdx;

  const fx = x - x0;
  const fy = y - y0;
  const fz = z - z0;

  const i000 = ((z0 * n + y0) * n + x0) * 3;
  const i100 = ((z0 * n + y0) * n + x1) * 3;
  const i010 = ((z0 * n + y1) * n + x0) * 3;
  const i110 = ((z0 * n + y1) * n + x1) * 3;
  const i001 = ((z1 * n + y0) * n + x0) * 3;
  const i101 = ((z1 * n + y0) * n + x1) * 3;
  const i011 = ((z1 * n + y1) * n + x0) * 3;
  const i111 = ((z1 * n + y1) * n + x1) * 3;

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const c00 = data[i000 + c] + (data[i100 + c] - data[i000 + c]) * fx;
    const c10 = data[i010 + c] + (data[i110 + c] - data[i010 + c]) * fx;
    const c01 = data[i001 + c] + (data[i101 + c] - data[i001 + c]) * fx;
    const c11 = data[i011 + c] + (data[i111 + c] - data[i011 + c]) * fx;
    const c0 = c00 + (c10 - c00) * fy;
    const c1 = c01 + (c11 - c01) * fy;
    out[c] = c0 + (c1 - c0) * fz;
  }
  return out;
}

export function resampleLut(lut: LutData, size: number): LutData {
  if (lut.size === size) {
    return {
      title: lut.title,
      size: lut.size,
      data: new Float32Array(lut.data),
    };
  }

  const out = new Float32Array(size * size * size * 3);
  const inv = 1 / (size - 1);
  let ptr = 0;

  for (let bi = 0; bi < size; bi++) {
    const b = bi * inv;
    for (let gi = 0; gi < size; gi++) {
      const g = gi * inv;
      for (let ri = 0; ri < size; ri++) {
        const r = ri * inv;
        const [sr, sg, sb] = sampleLut(lut, r, g, b);
        out[ptr] = sr;
        out[ptr + 1] = sg;
        out[ptr + 2] = sb;
        ptr += 3;
      }
    }
  }

  return {
    title: lut.title,
    size,
    data: out,
  };
}

export function toLutData(
  parsed: CubeParsed,
  opts?: { maxSize?: number; size1D?: number },
): LutData {
  const maxSize = opts?.maxSize ?? 65;
  const size1D = opts?.size1D ?? 33;
  const [minR, minG, minB] = parsed.domainMin;
  const [maxR, maxG, maxB] = parsed.domainMax;
  const spanR = maxR - minR;
  const spanG = maxG - minG;
  const spanB = maxB - minB;

  if (parsed.kind === '1d') {
    const m = parsed.size;
    const maxIdx1D = m - 1;
    const src = parsed.data;
    const n = Math.min(size1D, maxSize);
    const inv = 1 / (n - 1);

    const curveR = new Float32Array(n);
    const curveG = new Float32Array(n);
    const curveB = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const x = i * inv;

      const uR = clamp01((x - minR) / spanR) * maxIdx1D;
      const r0 = Math.floor(uR);
      const r1 = r0 < maxIdx1D ? r0 + 1 : maxIdx1D;
      const fR = uR - r0;
      curveR[i] = clamp01(src[r0 * 3] + (src[r1 * 3] - src[r0 * 3]) * fR);

      const uG = clamp01((x - minG) / spanG) * maxIdx1D;
      const g0 = Math.floor(uG);
      const g1 = g0 < maxIdx1D ? g0 + 1 : maxIdx1D;
      const fG = uG - g0;
      curveG[i] = clamp01(
        src[g0 * 3 + 1] + (src[g1 * 3 + 1] - src[g0 * 3 + 1]) * fG,
      );

      const uB = clamp01((x - minB) / spanB) * maxIdx1D;
      const b0 = Math.floor(uB);
      const b1 = b0 < maxIdx1D ? b0 + 1 : maxIdx1D;
      const fB = uB - b0;
      curveB[i] = clamp01(
        src[b0 * 3 + 2] + (src[b1 * 3 + 2] - src[b0 * 3 + 2]) * fB,
      );
    }

    const out = new Float32Array(n * n * n * 3);
    let ptr = 0;
    for (let bi = 0; bi < n; bi++) {
      const vb = curveB[bi];
      for (let gi = 0; gi < n; gi++) {
        const vg = curveG[gi];
        for (let ri = 0; ri < n; ri++) {
          out[ptr] = curveR[ri];
          out[ptr + 1] = vg;
          out[ptr + 2] = vb;
          ptr += 3;
        }
      }
    }

    return {
      title: parsed.title,
      size: n,
      data: out,
    };
  }

  // 3D LUT
  const isStandardDomain =
    minR === 0 &&
    minG === 0 &&
    minB === 0 &&
    maxR === 1 &&
    maxG === 1 &&
    maxB === 1;

  let working: LutData;
  if (isStandardDomain) {
    working = {
      title: parsed.title,
      size: parsed.size,
      data: new Float32Array(parsed.data),
    };
  } else {
    const n = parsed.size;
    const inv = 1 / (n - 1);
    const rawLut: LutData = {
      title: parsed.title,
      size: n,
      data: parsed.data,
    };
    const domainNormalized = new Float32Array(n * n * n * 3);
    let ptr = 0;
    for (let bi = 0; bi < n; bi++) {
      const b = clamp01((bi * inv - minB) / spanB);
      for (let gi = 0; gi < n; gi++) {
        const g = clamp01((gi * inv - minG) / spanG);
        for (let ri = 0; ri < n; ri++) {
          const r = clamp01((ri * inv - minR) / spanR);
          const [sr, sg, sb] = sampleLut(rawLut, r, g, b);
          domainNormalized[ptr] = sr;
          domainNormalized[ptr + 1] = sg;
          domainNormalized[ptr + 2] = sb;
          ptr += 3;
        }
      }
    }
    working = {
      title: parsed.title,
      size: n,
      data: domainNormalized,
    };
  }

  if (working.size > maxSize) {
    working = resampleLut(working, maxSize);
  }

  const outData = working.data;
  for (let i = 0; i < outData.length; i++) {
    outData[i] = clamp01(outData[i]);
  }

  return working;
}

export function identityLut(size: number): LutData {
  const data = new Float32Array(size * size * size * 3);
  const inv = 1 / (size - 1);
  let ptr = 0;
  for (let k = 0; k < size; k++) {
    const b = k * inv;
    for (let j = 0; j < size; j++) {
      const g = j * inv;
      for (let i = 0; i < size; i++) {
        data[ptr] = i * inv;
        data[ptr + 1] = g;
        data[ptr + 2] = b;
        ptr += 3;
      }
    }
  }
  return {
    title: 'Identity',
    size,
    data,
  };
}

function lutToU16LeBytes(lut: LutData): Uint8Array {
  const src = lut.data;
  const len = src.length;
  const bytes = new Uint8Array(len * 2);
  for (let i = 0; i < len; i++) {
    const u16 = Math.round(clamp01(src[i]) * 65535);
    bytes[i * 2] = u16 & 0xff;
    bytes[i * 2 + 1] = (u16 >>> 8) & 0xff;
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString(
      'base64',
    );
  }
  // Chunk size divisible by 3 so btoa on intermediate chunks never adds '=' padding
  const CHUNK_SIZE = 24576;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    let bin = '';
    for (let j = 0; j < sub.length; j++) {
      bin += String.fromCharCode(sub[j]);
    }
    chunks.push(btoa(bin));
  }
  return chunks.join('');
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0) {
    throw new Error('bad lut payload');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    throw new Error('bad lut payload');
  }
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function encodeLutPayload(lut: LutData, name: string): LutAssetPayload {
  const bytes = lutToU16LeBytes(lut);
  return {
    name,
    size: lut.size,
    encoding: 'u16le-base64',
    data: bytesToBase64(bytes),
  };
}

export function decodeLutPayload(p: LutAssetPayload): LutData {
  if (
    !p ||
    typeof p !== 'object' ||
    p.encoding !== 'u16le-base64' ||
    typeof p.name !== 'string' ||
    typeof p.size !== 'number' ||
    !Number.isInteger(p.size) ||
    p.size < 2 ||
    p.size > 65 ||
    typeof p.data !== 'string'
  ) {
    throw new Error('bad lut payload');
  }

  const expectedFloats = p.size * p.size * p.size * 3;
  const expectedBytes = expectedFloats * 2;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(p.data);
  } catch {
    throw new Error('bad lut payload');
  }

  if (bytes.byteLength !== expectedBytes) {
    throw new Error('bad lut payload');
  }

  const data = new Float32Array(expectedFloats);
  const inv65535 = 1 / 65535;
  for (let i = 0; i < expectedFloats; i++) {
    const u16 = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    data[i] = u16 * inv65535;
  }

  return {
    title: p.name,
    size: p.size,
    data,
  };
}

export async function lutId(lut: LutData): Promise<string> {
  const bytes = lutToU16LeBytes(lut);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hashBytes = new Uint8Array(hashBuffer, 0, 8);
  let hex = '';
  for (let i = 0; i < 8; i++) {
    hex += hashBytes[i].toString(16).padStart(2, '0');
  }
  return `lut-${hex}`;
}
