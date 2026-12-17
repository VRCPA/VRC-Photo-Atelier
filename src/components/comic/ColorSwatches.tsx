import { useEffect, useId, useRef } from 'react';
import { ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { Pipette } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { IconButton, Tip } from '../ui';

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

function sameColor(a: string, b: string): boolean {
  const left = a.trim().toLowerCase(), right = b.trim().toLowerCase();
  return left === right || (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(left) && toHex(left) === toHex(right));
}

function toHex(value: string): string {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  return '#111111';
}

/** Eight artwork swatches plus the system color picker. Values are page colors, not theme colors. */
export function ColorSwatches({ label, value, onChange, onCommit }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
}) {
  const t = useT();
  const labelId = useId();
  const input = useRef<HTMLInputElement>(null);
  const rafRef = useRef(0);
  const pendingRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const callbacksRef = useRef({ onChange, onCommit });
  callbacksRef.current = { onChange, onCommit };

  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onNativeCommit = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      const next = pendingRef.current ?? el.value;
      pendingRef.current = null;
      dirtyRef.current = false;
      callbacksRef.current.onChange(next);
      callbacksRef.current.onCommit?.(next);
    };
    el.addEventListener('change', onNativeCommit);
    return () => {
      el.removeEventListener('change', onNativeCommit);
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  const selected = SWATCHES.find(swatch => sameColor(value, swatch.value));
  return <div className="comic-colors">
    <div className="comic-colors-heading">
      <span className="comic-colors-label" id={labelId}>{label}</span>
      <IconButton icon={<Pipette size={14} />} className="comic-color-custom" label={`${label}: ${t('comic.color.custom')}`} tip={t('comic.color.custom')} onPress={() => input.current?.click()} />
    </div>
    <ToggleButtonGroup className="comic-swatches" isDetached selectionMode="single" disallowEmptySelection aria-labelledby={labelId}
      selectedKeys={new Set(selected ? [selected.id] : [])} onSelectionChange={keys => {
        const swatch = SWATCHES.find(entry => keys.has(entry.id));
        if (swatch) {
          onChange(swatch.value);
          onCommit?.(swatch.value);
        }
      }}>
      {SWATCHES.map(swatch => <Tip key={swatch.id} tip={t(swatch.key)}><ToggleButton id={swatch.id} aria-label={t(swatch.key)} className="comic-swatch">
        <span className={`comic-swatch-dot ${swatch.value === 'transparent' ? 'is-clear' : ''}`}
          style={swatch.value === 'transparent' ? undefined : { background: swatch.value }} />
      </ToggleButton></Tip>)}
    </ToggleButtonGroup>
    <input
      ref={input}
      tabIndex={-1}
      className="comic-color-input"
      type="color"
      value={toHex(value)}
      aria-label={`${label}: ${t('comic.color.custom')}`}
      onChange={event => {
        const next = event.target.value;
        pendingRef.current = next;
        dirtyRef.current = true;
        if (!onCommit) {
          onChange(next);
          return;
        }
        if (!rafRef.current) {
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = 0;
            if (pendingRef.current !== null) {
              const latest = pendingRef.current;
              pendingRef.current = null;
              callbacksRef.current.onChange(latest);
            }
          });
        }
      }}
      onBlur={event => {
        if (!dirtyRef.current) return;
        dirtyRef.current = false;
        if (rafRef.current) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = 0;
        }
        const next = pendingRef.current ?? event.currentTarget.value;
        pendingRef.current = null;
        onChange(next);
        onCommit?.(next);
      }}
    />
  </div>;
}
