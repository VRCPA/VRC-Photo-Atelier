import { CubeErrorCode, CubeParsed, CubeParseResult, LutData } from './types';
import { APP_NAME } from '../constants/brand';

const MAX_CUBE_TEXT_LENGTH = 64 * 1024 * 1024;

function fail(
  code: CubeErrorCode,
  extra?: { line?: number; expected?: number; got?: number },
): CubeParseResult {
  return { ok: false, error: { code, ...extra } };
}

function isValidFloatToken(token: string): boolean {
  const len = token.length;
  if (len === 0) return false;
  let i = 0;
  let ch = token.charCodeAt(0);
  if (ch === 43 || ch === 45) {
    i++;
    if (i === len) return false;
  }
  let hasDigits = false;
  while (i < len) {
    ch = token.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      hasDigits = true;
      i++;
    } else {
      break;
    }
  }
  if (i < len && token.charCodeAt(i) === 46) {
    i++;
    while (i < len) {
      ch = token.charCodeAt(i);
      if (ch >= 48 && ch <= 57) {
        hasDigits = true;
        i++;
      } else {
        break;
      }
    }
  }
  if (!hasDigits) return false;
  if (i < len) {
    ch = token.charCodeAt(i);
    if (ch === 101 || ch === 69) {
      i++;
      if (i === len) return false;
      ch = token.charCodeAt(i);
      if (ch === 43 || ch === 45) {
        i++;
        if (i === len) return false;
      }
      let expDigits = false;
      while (i < len) {
        ch = token.charCodeAt(i);
        if (ch >= 48 && ch <= 57) {
          expDigits = true;
          i++;
        } else {
          return false;
        }
      }
      if (!expDigits) return false;
    } else {
      return false;
    }
  }
  return true;
}

function parseFiniteFloat(token: string): number {
  if (!isValidFloatToken(token)) return NaN;
  const v = Number(token);
  return Number.isFinite(v) ? v : NaN;
}

function stripCommentForTitle(rawRest: string): string {
  const firstQuote = rawRest.indexOf('"');
  if (firstQuote !== -1) {
    const secondQuote = rawRest.indexOf('"', firstQuote + 1);
    if (secondQuote !== -1) {
      return rawRest.slice(firstQuote + 1, secondQuote);
    }
  }
  const hashIdx = rawRest.indexOf('#');
  const clean = hashIdx !== -1 ? rawRest.slice(0, hashIdx) : rawRest;
  const trimmed = clean.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function parseCube(text: string): CubeParseResult {
  try {
    if (typeof text !== 'string') {
      return fail('empty');
    }
    if (text.length > MAX_CUBE_TEXT_LENGTH) {
      return fail('tooLarge');
    }

    const totalLen = text.length;
    let pos = totalLen > 0 && text.charCodeAt(0) === 0xfeff ? 1 : 0;
    let lineNum = 0;
    let nonEmptyLines = 0;

    let title = '';
    let size1D: number | null = null;
    let size3D: number | null = null;
    let domainMin: [number, number, number] = [0, 0, 0];
    let domainMax: [number, number, number] = [1, 1, 1];
    const warnings: string[] = [];

    let data: Float32Array | null = null;
    let preData: number[] = [];
    let dataRows = 0;

    while (pos < totalLen) {
      lineNum++;
      let lineEnd = pos;
      while (lineEnd < totalLen) {
        const c = text.charCodeAt(lineEnd);
        if (c === 10 || c === 13) break;
        lineEnd++;
      }

      const nextPos =
        lineEnd < totalLen &&
        text.charCodeAt(lineEnd) === 13 &&
        lineEnd + 1 < totalLen &&
        text.charCodeAt(lineEnd + 1) === 10
          ? lineEnd + 2
          : lineEnd < totalLen
            ? lineEnd + 1
            : totalLen;

      let s = pos;
      while (s < lineEnd) {
        const c = text.charCodeAt(s);
        if (c === 32 || c === 9) s++;
        else break;
      }

      pos = nextPos;

      if (s >= lineEnd || text.charCodeAt(s) === 35) {
        continue;
      }

      const firstChar = text.charCodeAt(s);
      const isAlpha =
        (firstChar >= 65 && firstChar <= 90) ||
        (firstChar >= 97 && firstChar <= 122) ||
        firstChar === 95;

      if (isAlpha) {
        let kwEnd = s;
        while (kwEnd < lineEnd) {
          const c = text.charCodeAt(kwEnd);
          if (c === 32 || c === 9 || c === 35) break;
          kwEnd++;
        }
        const rawKw = text.slice(s, kwEnd);
        const upperKw = rawKw.toUpperCase();

        if (upperKw !== 'NAN' && upperKw !== 'INFINITY' && upperKw !== 'INF') {
          nonEmptyLines++;
          if (upperKw === 'TITLE') {
            title = stripCommentForTitle(text.slice(kwEnd, lineEnd));
            continue;
          }

          let effEnd = lineEnd;
          for (let i = kwEnd; i < lineEnd; i++) {
            if (text.charCodeAt(i) === 35) {
              effEnd = i;
              break;
            }
          }
          const rest = text.slice(kwEnd, effEnd).trim();
          const parts = rest.length > 0 ? rest.split(/[ \t]+/) : [];

          if (upperKw === 'LUT_3D_SIZE') {
            if (size1D !== null) return fail('combinedUnsupported');
            if (size3D !== null) return fail('badSize');
            if (parts.length !== 1 || !/^\d+$/.test(parts[0])) return fail('badSize');
            const n = Number(parts[0]);
            if (!Number.isInteger(n) || n < 2 || n > 129) return fail('badSize');
            size3D = n;
            if (data === null) {
              data = new Float32Array(n * n * n * 3);
              if (preData.length > 0) {
                const copyLen = Math.min(preData.length, data.length);
                for (let i = 0; i < copyLen; i++) data[i] = preData[i];
                preData = [];
              }
            }
            continue;
          }

          if (upperKw === 'LUT_1D_SIZE') {
            if (size3D !== null) return fail('combinedUnsupported');
            if (size1D !== null) return fail('badSize');
            if (parts.length !== 1 || !/^\d+$/.test(parts[0])) return fail('badSize');
            const n = Number(parts[0]);
            if (!Number.isInteger(n) || n < 2 || n > 65536) return fail('badSize');
            size1D = n;
            if (data === null) {
              data = new Float32Array(n * 3);
              if (preData.length > 0) {
                const copyLen = Math.min(preData.length, data.length);
                for (let i = 0; i < copyLen; i++) data[i] = preData[i];
                preData = [];
              }
            }
            continue;
          }

          if (upperKw === 'DOMAIN_MIN') {
            if (parts.length !== 3) return fail('badDomain');
            const r = parseFiniteFloat(parts[0]);
            const g = parseFiniteFloat(parts[1]);
            const b = parseFiniteFloat(parts[2]);
            if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
              return fail('badDomain');
            }
            domainMin = [r, g, b];
            continue;
          }

          if (upperKw === 'DOMAIN_MAX') {
            if (parts.length !== 3) return fail('badDomain');
            const r = parseFiniteFloat(parts[0]);
            const g = parseFiniteFloat(parts[1]);
            const b = parseFiniteFloat(parts[2]);
            if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
              return fail('badDomain');
            }
            domainMax = [r, g, b];
            continue;
          }

          if (upperKw === 'LUT_1D_INPUT_RANGE' || upperKw === 'LUT_3D_INPUT_RANGE') {
            if (parts.length !== 2) return fail('badDomain');
            const lo = parseFiniteFloat(parts[0]);
            const hi = parseFiniteFloat(parts[1]);
            if (Number.isNaN(lo) || Number.isNaN(hi)) {
              return fail('badDomain');
            }
            domainMin = [lo, lo, lo];
            domainMax = [hi, hi, hi];
            continue;
          }

          warnings.push(`unknown keyword: ${rawKw} (line ${lineNum})`);
          continue;
        }
      }

      let effEnd = lineEnd;
      for (let i = s; i < lineEnd; i++) {
        if (text.charCodeAt(i) === 35) {
          effEnd = i;
          break;
        }
      }
      while (effEnd > s) {
        const c = text.charCodeAt(effEnd - 1);
        if (c === 32 || c === 9) effEnd--;
        else break;
      }
      if (effEnd <= s) continue;

      nonEmptyLines++;

      let p = s;
      const t0s = p;
      while (p < effEnd && text.charCodeAt(p) !== 32 && text.charCodeAt(p) !== 9) p++;
      const t0e = p;
      while (p < effEnd && (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9)) p++;
      const t1s = p;
      while (p < effEnd && text.charCodeAt(p) !== 32 && text.charCodeAt(p) !== 9) p++;
      const t1e = p;
      while (p < effEnd && (text.charCodeAt(p) === 32 || text.charCodeAt(p) === 9)) p++;
      const t2s = p;
      while (p < effEnd && text.charCodeAt(p) !== 32 && text.charCodeAt(p) !== 9) p++;
      const t2e = p;

      if (t0s === t0e || t1s === t1e || t2s === t2e || p < effEnd) {
        return fail('badNumber', { line: lineNum });
      }

      const v0 = parseFiniteFloat(text.slice(t0s, t0e));
      const v1 = parseFiniteFloat(text.slice(t1s, t1e));
      const v2 = parseFiniteFloat(text.slice(t2s, t2e));
      if (Number.isNaN(v0) || Number.isNaN(v1) || Number.isNaN(v2)) {
        return fail('badNumber', { line: lineNum });
      }

      const offset = dataRows * 3;
      dataRows++;
      if (data !== null) {
        if (offset + 2 < data.length) {
          data[offset] = v0;
          data[offset + 1] = v1;
          data[offset + 2] = v2;
        }
      } else {
        preData.push(v0, v1, v2);
      }
    }

    if (nonEmptyLines === 0) {
      return fail('empty');
    }

    if (size3D === null && size1D === null) {
      return fail('noSize');
    }

    if (
      domainMin[0] >= domainMax[0] ||
      domainMin[1] >= domainMax[1] ||
      domainMin[2] >= domainMax[2]
    ) {
      return fail('badDomain');
    }

    const kind: '3d' | '1d' = size3D !== null ? '3d' : '1d';
    const size = (size3D ?? size1D)!;
    const expected = kind === '3d' ? size * size * size : size;

    if (dataRows !== expected) {
      return fail('countMismatch', { expected, got: dataRows });
    }

    const parsed: CubeParsed = {
      kind,
      title,
      size,
      domainMin,
      domainMax,
      data: data ?? new Float32Array(preData),
    };

    return { ok: true, lut: parsed, warnings };
  } catch {
    return fail('badNumber', { line: 1 });
  }
}

export function serializeCube(
  lut: LutData,
  opts: { title: string; comments?: string[] },
): string {
  const rawTitle = (opts?.title ?? '').replace(/["\r\n]/g, '').trim();
  const safeTitle = rawTitle.length > 0 ? rawTitle : `${APP_NAME} LUT`;
  const lines: string[] = [`# Created by ${APP_NAME}`];

  if (opts?.comments) {
    for (const comment of opts.comments) {
      const cleanComment = String(comment).replace(/[\r\n]+/g, ' ').trim();
      lines.push(`# ${cleanComment}`);
    }
  }

  lines.push(`TITLE "${safeTitle}"`);
  lines.push(`LUT_3D_SIZE ${lut.size}`);
  lines.push('DOMAIN_MIN 0.0 0.0 0.0');
  lines.push('DOMAIN_MAX 1.0 1.0 1.0');
  lines.push('');

  const data = lut.data;
  const total = lut.size * lut.size * lut.size * 3;
  for (let i = 0; i < total; i += 3) {
    lines.push(
      `${data[i].toFixed(6)} ${data[i + 1].toFixed(6)} ${data[i + 2].toFixed(6)}`,
    );
  }

  return lines.join('\n') + '\n';
}
