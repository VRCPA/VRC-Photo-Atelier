/** 样式选项：按 schema 校验 / 钳制 / 补默认值（纯函数）。 */
import { isHexColor } from './draw/color';
import type { BorderOptionSchema, BorderOptionValue, BorderStyleDef, BorderStyleState } from './types';

/** 合法则返回规范化后的值，否则 undefined */
export function sanitizeOptionValue(schema: BorderOptionSchema, v: unknown): BorderOptionValue | undefined {
  switch (schema.kind) {
    case 'color': return isHexColor(v) ? v.toLowerCase() : undefined;
    case 'toggle': return typeof v === 'boolean' ? v : undefined;
    case 'choice': return typeof v === 'string' && schema.choices.some(c => c.id === v) ? v : undefined;
    case 'range': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
      const stepped = schema.min + Math.round((v - schema.min) / schema.step) * schema.step;
      return Math.max(schema.min, Math.min(schema.max, Number(stepped.toFixed(6))));
    }
  }
}

export function resolveStyleOptions(style: BorderStyleDef, state: BorderStyleState | undefined): Record<string, BorderOptionValue> {
  const out: Record<string, BorderOptionValue> = {};
  for (const o of style.options) out[o.id] = sanitizeOptionValue(o, state?.options[o.id]) ?? o.default;
  return out;
}
