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
    // Look for JPEG SOI marker: FF D8 FF (followed by E0, E1, DB, C0, etc.)
    if (
      bytes[i] === 0xff &&
      bytes[i + 1] === 0xd8 &&
      bytes[i + 2] === 0xff &&
      (bytes[i + 3] === 0xe0 ||
        bytes[i + 3] === 0xe1 ||
        bytes[i + 3] === 0xdb ||
        bytes[i + 3] === 0xc0 ||
        bytes[i + 3] === 0xfe)
    ) {
      const start = i;
      // Search forward for EOI marker (FF D9) that gives a substantial JPEG (> 32KB)
      let j = start + 4;
      let lastEoi = -1;
      // Limit scan per candidate to 25MB
      const maxEnd = Math.min(len - 1, start + 25 * 1024 * 1024);
      while (j < maxEnd) {
        if (bytes[j] === 0xff && bytes[j + 1] === 0xd9) {
          lastEoi = j + 2;
          if (lastEoi - start > 150 * 1024) {
            break;
          }
        }
        j++;
      }
      if (lastEoi !== -1 && lastEoi - start > bestLen) {
        bestStart = start;
        bestEnd = lastEoi;
        bestLen = lastEoi - start;
      }
      i = lastEoi !== -1 ? lastEoi : i + 4096;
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
