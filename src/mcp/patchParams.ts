/**
 * Shared global DevelopParams patching/validation for MCP tools (`agent.ts` & `livecamEntry.tsx`).
 */
import { BOKEH_SHAPES, STAR_POINTS } from '../types/editor';
import type { BokehShape, DevelopParams, StarPoints } from '../types/editor';
import { cloneParams, sanitizeParams } from '../constants/defaults';
import {
  CG_WHEELS,
  COLOR_GRADING_RANGES,
  COLOR_WHEEL_RANGES,
  CURVE_CHANNELS,
  CURVE_PARAMS,
  CURVE_POINT_COUNT,
  CURVE_POINT_RANGES,
  GLOBAL_RANGES,
  HSL_RANGES,
  TONE_CURVE_RANGES,
} from '../constants/paramRanges';
import type { NumberRange } from '../constants/paramRanges';
import { HSL_BANDS as HSL_BAND_DEFS } from '../constants/hsl';

const HSL_BANDS = HSL_BAND_DEFS.map((band) => band.key);

const round = (v: number, step: number) => Math.round(v / step) * step;

export function clampParamNum(key: string, v: unknown, range: NumberRange, notes: string[]): number {
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${key} must be a number`);
  const c = Math.max(range[0], Math.min(range[1], n));
  if (c !== n) notes.push(`${key} clamped to ${c}`);
  return range[1] - range[0] <= 10 ? Number(c.toFixed(2)) : round(c, 1);
}

function isObj(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** 把 AI 传来的部分参数合并到 base 上；未知键直接报错，让 AI 知道写错了哪里 */
export function applyGlobalPatch(base: DevelopParams, patch: Record<string, any>, notes: string[]): DevelopParams {
  const next = cloneParams(base);
  const unknown: string[] = [];
  for (const [key, val] of Object.entries(patch)) {
    if (key in GLOBAL_RANGES) {
      (next as any)[key] = clampParamNum(key, val, GLOBAL_RANGES[key], notes);
    } else if (key === 'bokehShape') {
      if (!(BOKEH_SHAPES as readonly unknown[]).includes(val)) throw new Error(`bokehShape must be one of ${BOKEH_SHAPES.join(', ')}`);
      next.bokehShape = val as BokehShape;
    } else if (key === 'starPoints') {
      if (!(STAR_POINTS as readonly unknown[]).includes(val)) throw new Error(`starPoints must be one of ${STAR_POINTS.join(', ')}`);
      next.starPoints = val as StarPoints;
    } else if (key === 'hsl') {
      if (!isObj(val)) throw new Error('hsl must be an object');
      for (const [band, ch] of Object.entries(val)) {
        if (!(HSL_BANDS as readonly string[]).includes(band) || !isObj(ch)) {
          unknown.push(`hsl.${band}`);
          continue;
        }
        const cur = (next.hsl as any)[band];
        for (const [k, v] of Object.entries(ch)) {
          if (!Object.hasOwn(HSL_RANGES, k)) unknown.push(`hsl.${band}.${k}`);
          else cur[k] = clampParamNum(`hsl.${band}.${k}`, v, HSL_RANGES[k], notes);
        }
      }
    } else if (key === 'colorGrading') {
      if (!isObj(val)) throw new Error('colorGrading must be an object');
      const cg = next.colorGrading as any;
      for (const [k, v] of Object.entries(val)) {
        if ((CG_WHEELS as readonly string[]).includes(k) && isObj(v)) {
          cg[k] = cg[k] ?? { hue: 0, sat: 0, lum: 0 };
          for (const [wk, wv] of Object.entries(v)) {
            const r = Object.hasOwn(COLOR_WHEEL_RANGES, wk) ? COLOR_WHEEL_RANGES[wk] : null;
            if (!r) unknown.push(`colorGrading.${k}.${wk}`);
            else cg[k][wk] = clampParamNum(`colorGrading.${k}.${wk}`, wv, r, notes);
          }
        } else if (k === 'blending') cg.blending = clampParamNum('colorGrading.blending', v, COLOR_GRADING_RANGES.blending, notes);
        else if (k === 'balance') cg.balance = clampParamNum('colorGrading.balance', v, COLOR_GRADING_RANGES.balance, notes);
        else unknown.push(`colorGrading.${k}`);
      }
    } else if (key === 'toneCurve') {
      if (!isObj(val)) throw new Error('toneCurve must be an object');
      const tc = next.toneCurve as any;
      for (const [k, v] of Object.entries(val)) {
        if ((CURVE_PARAMS as readonly string[]).includes(k)) tc[k] = clampParamNum(`toneCurve.${k}`, v, TONE_CURVE_RANGES[k], notes);
        else if ((CURVE_CHANNELS as readonly string[]).includes(k)) {
          if (!Array.isArray(v) || v.length < CURVE_POINT_COUNT[0] || v.length > CURVE_POINT_COUNT[1]) throw new Error(`toneCurve.${k} needs 2-16 points`);
          const pts = v
            .map((p: any) => ({
              x: Math.max(CURVE_POINT_RANGES.x[0], Math.min(CURVE_POINT_RANGES.x[1], Number(p?.x))),
              y: Math.max(CURVE_POINT_RANGES.y[0], Math.min(CURVE_POINT_RANGES.y[1], Number(p?.y))),
            }))
            .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
            .sort((a, b) => a.x - b.x);
          if (pts.length < CURVE_POINT_COUNT[0]) throw new Error(`toneCurve.${k} has invalid points`);
          tc[k] = pts;
        } else unknown.push(`toneCurve.${k}`);
      }
    } else if (key === 'lut') {
      notes.push('lut can only be changed with apply_preset');
    } else unknown.push(key);
  }
  if (unknown.length) throw new Error(`Unknown adjustment keys: ${unknown.join(', ')}. See the set_adjustments description for valid keys.`);
  return sanitizeParams(next);
}
