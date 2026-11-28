import React, { useId, useRef, useEffect } from 'react';
import { useT } from '../i18n';
import { Tip, TipTrigger } from './ui';

interface ProSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  trackGradient?: string;
  accentColor?: string;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
  onCommit?: (label: string) => void;
}

const ProSliderImpl: React.FC<ProSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  unit = '',
  trackGradient,
  accentColor,
  formatValue,
  onChange,
  onCommit,
}) => {
  const t = useT();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const dirtyRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;

  // Sync CSS custom properties for progress() and attr() fallback per modern-web-guidance `slider`
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.setProperty('--attr-min', String(min));
    el.style.setProperty('--attr-max', String(max));
    el.style.setProperty('--control-value', String(value));
  }, [min, max, value]);

  // 双向参数（如 -100..100）从 0 处开始填充，与 Lightroom / 照片 App 一致
  const zero = min < 0 && max > 0 ? ((0 - min) / (max - min)) * 100 : 0;

  const handleReset = () => {
    if (valueRef.current !== defaultValue) {
      valueRef.current = defaultValue;
      dirtyRef.current = false;
      onChange(defaultValue);
      onCommit?.(t('common.resetValue', { label }));
    }
  };

  const commitChange = (v: number) => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    onCommit?.(`${label} ${v > 0 && min < 0 ? '+' : ''}${step < 1 ? v.toFixed(2) : Math.round(v)}`);
  };

  const formatted = formatValue
    ? formatValue(value)
    : `${value > 0 && min < 0 ? '+' : ''}${
        step < 1 ? value.toFixed(2) : Math.round(value)
      }${unit}`;

  const isModified = Math.abs(value - defaultValue) > (step < 1 ? 0.005 : 0.1);

  return (
    <Tip tip={t('common.dblReset')} placement="top">
      <TipTrigger as="div" className="pro-slider-row" tabIndex={-1} onDoubleClick={handleReset}>
        <div className="pro-slider-header">
          <label htmlFor={id} className={`pro-slider-label ${isModified ? 'is-modified' : ''}`}>
            {label}
          </label>
          <span
            className={`pro-slider-value ${isModified ? 'is-modified' : ''}`}
            aria-live="off"
          >
            {formatted}
          </span>
        </div>
        <div className="pro-slider-track-wrap">
          <input
            ref={inputRef}
            id={id}
            type="range"
            className={`pro-range-input ${trackGradient ? 'has-custom-gradient' : ''} ${zero > 0 ? 'is-bipolar' : ''}`}
            min={min}
            max={max}
            step={step}
            value={value}
            aria-valuetext={`${label} ${formatted}`}
            style={
              {
                '--attr-min': min,
                '--attr-max': max,
                '--control-value': value,
                '--zero': `${zero}%`,
                ...(trackGradient ? { '--custom-track-bg': trackGradient } : {}),
                ...(accentColor ? { '--slider-fill-color': accentColor } : {}),
              } as React.CSSProperties
            }
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              e.currentTarget.style.setProperty('--control-value', String(v));
              if (v === valueRef.current) return;
              valueRef.current = v;
              dirtyRef.current = true;
              onChange(v);
            }}
            onPointerUp={(e) => {
              commitChange(parseFloat(e.currentTarget.value));
            }}
            onKeyUp={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                commitChange(parseFloat(e.currentTarget.value));
              }
            }}
          />
        </div>
      </TipTrigger>
    </Tip>
  );
};

/** Memoized: unchanged sliders skip re-rendering while another one is dragged (pass stable callbacks). */
export const ProSlider = React.memo(ProSliderImpl);
