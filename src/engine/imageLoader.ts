/**
 * Universal Image & Camera RAW Preview Loader
 * - Loads standard JPG/PNG/WebP/AVIF/BMP/GIF via fast ObjectURL or DataURL
 * - If a user imports a camera RAW file (.ARW, .CR2, .CR3, .NEF, .DNG, .ORF, .RW2, .RAF),
 *   automatically scans the binary buffer for the largest embedded full-size JPEG preview!
 */
import { t } from '../i18n';
import { MEDIA_SCHEME } from '../constants/brand';

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // 跨源地址（http/https、工作目录 vrcpa://）需要 CORS，否则 WebGL 无法读取像素；data:/blob: 不需要
    if (src.startsWith(`${MEDIA_SCHEME}:`) || /^https?:/.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      if ((img.naturalWidth || img.width) > 0) {
        resolve(img);
      } else {
        reject(new Error('Image loaded with 0 width'));
      }
    };
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/** Walk a single JPEG stream starting at `start` (FF D8) and return exclusive end index after its matching EOI (FF D9), or -1 if invalid. */
function findJpegStreamEnd(bytes: Uint8Array, start: number, maxEnd: number): number {
  let j = start + 2;
  while (j + 1 < maxEnd) {
    if (bytes[j] !== 0xff) return -1;
    while (j < maxEnd && bytes[j] === 0xff) j++;
    if (j >= maxEnd) return -1;
    const marker = bytes[j++];
    if (marker === 0xd9) return j; // EOI
    if (marker === 0x00 || marker === 0xd8) return -1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (j + 1 >= maxEnd) return -1;
    const segLen = (bytes[j] << 8) | bytes[j + 1];
    if (segLen < 2 || j + segLen > maxEnd) return -1;
    j += segLen;
    if (marker === 0xda) {
      // Entropy-coded scan data: FF 00 is stuffed literal; FF D0..D7 are restart markers; any other FF xx ends the scan.
      while (j + 1 < maxEnd) {
        if (bytes[j] !== 0xff) {
          j++;
          continue;
        }
        let k = j + 1;
        while (k < maxEnd && bytes[k] === 0xff) k++;
        if (k >= maxEnd) return -1;
        const next = bytes[k];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          j = k + 1;
          continue;
        }
        j = k - 1; // Position on final 0xFF so outer marker loop handles next marker (EOI or next SOS/DHT)
        break;
      }
    }
  }
  return -1;
}

/**
 * Extracts the largest embedded JPEG stream (FF D8 FF ... FF D9) from a Camera RAW binary buffer
 */
function extractLargestJpegFromRawBuffer(buffer: ArrayBuffer): Blob | null {
  const bytes = new Uint8Array(buffer);
  const len = bytes.length;
  let bestStart = -1;
  let bestEnd = -1;
  let bestLen = 0;

  let i = 0;
  while (i < len - 4) {
    // Look for JPEG SOI marker: FF D8 FF (followed by E0..EF, DB, C0..C4, FE, DA)
    if (
      bytes[i] === 0xff &&
      bytes[i + 1] === 0xd8 &&
      bytes[i + 2] === 0xff &&
      ((bytes[i + 3] >= 0xe0 && bytes[i + 3] <= 0xef) ||
        bytes[i + 3] === 0xdb ||
        (bytes[i + 3] >= 0xc0 && bytes[i + 3] <= 0xc4) ||
        bytes[i + 3] === 0xfe ||
        bytes[i + 3] === 0xda)
    ) {
      const start = i;
      const maxEnd = Math.min(len, start + 25 * 1024 * 1024);
      const end = findJpegStreamEnd(bytes, start, maxEnd);
      if (end !== -1) {
        const size = end - start;
        if (size > bestLen) {
          bestStart = start;
          bestEnd = end;
          bestLen = size;
        }
        i = end;
      } else {
        i += 2;
      }
    } else {
      i++;
    }
  }

  if (bestStart !== -1 && bestLen > 8192) {
    return new Blob([bytes.subarray(bestStart, bestEnd)], { type: 'image/jpeg' });
  }
  return null;
}

export async function decodeUserImageFile(
  file: File
): Promise<{ url: string; width: number; height: number; format: string }> {
  const ext = file.name.split('.').pop()?.toUpperCase() || 'IMG';
  const rawExts = ['ARW', 'CR2', 'CR3', 'NEF', 'DNG', 'ORF', 'RW2', 'PEF', 'RAF', 'SRW'];

  // 1. Try direct browser image decoding first via ObjectURL
  if (!rawExts.includes(ext)) {
    try {
      const objUrl = URL.createObjectURL(file);
      const img = await loadImageElement(objUrl);
      return {
        url: objUrl,
        width: img.naturalWidth || img.width || 1440,
        height: img.naturalHeight || img.height || 960,
        format: ext,
      };
    } catch {
      // Fall through to binary JPEG extractor
    }
  }

  // 2. Fallback / Camera RAW embedded preview extraction
  const buffer = await file.arrayBuffer();
  const jpegBlob = extractLargestJpegFromRawBuffer(buffer);
  if (jpegBlob) {
    const objUrl = URL.createObjectURL(jpegBlob);
    const img = await loadImageElement(objUrl);
    return {
      url: objUrl,
      width: img.naturalWidth || img.width || 1440,
      height: img.naturalHeight || img.height || 960,
      format: `${ext} RAW`,
    };
  }

  // 3. Final fallback: DataURL
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const img = await loadImageElement(dataUrl);
  return {
    url: dataUrl,
    width: img.naturalWidth || img.width || 1440,
    height: img.naturalHeight || img.height || 960,
    format: ext,
  };
}

const rawUrlCache = new Map<string, string>();

/**
 * 加载照片原图。工作目录中的 RAW 文件：读取二进制并提取最大的内嵌 JPEG 预览。
 */
export async function loadPhotoSource(url: string, name: string): Promise<HTMLImageElement> {
  const ext = (name.split('.').pop() || '').toUpperCase();
  const isRaw = ['ARW', 'CR2', 'CR3', 'NEF', 'DNG', 'ORF', 'RW2', 'PEF', 'RAF', 'SRW'].includes(ext);
  if (!isRaw || !url.startsWith(`${MEDIA_SCHEME}:`)) return loadImageElement(url);
  let obj = rawUrlCache.get(url);
  if (!obj) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(t('err.readFile', { status: res.status }));
    const blob = extractLargestJpegFromRawBuffer(await res.arrayBuffer());
    if (!blob) throw new Error(t('err.noRawPreview'));
    obj = URL.createObjectURL(blob);
    rawUrlCache.set(url, obj);
    if (rawUrlCache.size > 12) {
      const [k, v] = rawUrlCache.entries().next().value as [string, string];
      URL.revokeObjectURL(v);
      rawUrlCache.delete(k);
    }
  }
  return loadImageElement(obj);
}
