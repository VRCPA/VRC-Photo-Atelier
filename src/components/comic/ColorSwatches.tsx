import { useId, useRef } from 'react';
import { Pipette } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';

const SWATCHES: { id: string; value: string; key: DictKey }[] = [
  { id: 'black', value: '#111111', key: 'comic.color.black' },
  { id: 'white', value: '#ffffff', key: 'comic.color.white' },
  { id: 'red', value: '#c62828', key: 'comic.color.red' },
  { id: 'yellow', value: '#f4bd32', key: 'comic.color.yellow' },
  { id: 'blue', value: '#1565c0', key: 'comic.color.blue' },
  { id: 'purple', value: '#6a3d9a', key: 'comic.color.purple' },
  { id: 'gray', value: '#9e9e9e', key: 'comic.color.gray' },
  { id: 'clear', value: 'transparent', key: 'comic.color.clear' },
];

const BLACK = new Set(['#000', '#000000', '#111', '#111111']);

function sameColor(a: string, b: string): boolean {
  const left = a.trim().toLowerCase(), right = b.trim().toLowerCase();
  return left === right || (BLACK.has(left) && BLACK.has(right));
}

function toHex(value: string): string {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return '#111111';
}

/** Eight artwork swatches plus the system color picker. Values are page colors, not theme colors. */
export function ColorSwatches({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const t = useT();
  const labelId = useId();
  const input = useRef<HTMLInputElement>(null);
  return <div className="comic-colors">
    <span className="comic-colors-label" id={labelId}>{label}</span>
    <div className="comic-swatches" role="radiogroup" aria-labelledby={labelId}>
      {SWATCHES.map(swatch => <button type="button" key={swatch.id} role="radio" aria-checked={sameColor(value, swatch.value)} aria-label={t(swatch.key)}
        className={`comic-swatch ${swatch.value === 'transparent' ? 'is-clear' : ''} ${sameColor(value, swatch.value) ? 'is-selected' : ''}`}
        style={swatch.value === 'transparent' ? undefined : { background: swatch.value }} onClick={() => onChange(swatch.value)} />)}
      <button type="button" className="comic-swatch comic-swatch-picker" aria-label={t('comic.color.custom')} onClick={() => input.current?.click()}><Pipette size={14} /></button>
      <input ref={input} tabIndex={-1} className="comic-color-input" type="color" value={toHex(value)} aria-label={t('comic.color.custom')} onChange={event => onChange(event.target.value)} />
    </div>
  </div>;
}
