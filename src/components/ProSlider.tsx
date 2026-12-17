import React, { useId, useRef, useEffect } from 'react';
import { useT } from '../i18n';
import { Tip, TipTrigger } from './ui';

export interface ProSliderStepControl {
  onStep: (dir: -1 | 1) => void;
  canDecrement?: boolean;
  canIncrement?: boolean;
  decrementLabel?: string;
  incrementLabel?: string;
}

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
  stepControl?: ProSliderStepControl;
  disabled?: boolean;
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
  stepControl,
  disabled = false,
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

  // 双向参数（如 -100..100）从 0 处开始向两侧填充
  const zero = min < 0 && max > 0 ? ((0 - min) / (max - min)) * 100 : 0;

  const handleReset = () => {
    if (disabled) return;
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

  const handleStep = (dir: -1 | 1) => {
    if (disabled || !stepControl) return;
    if (dir < 0 && stepControl.canDecrement === false) return;
    if (dir > 0 && stepControl.canIncrement === false) return;
    stepControl.onStep(dir);
  };

  return (
    <Tip tip={t('common.dblReset')} placement="top">
      <TipTrigger as="div" className="pro-slider-row" tabIndex={-1} onDoubleClick={handleReset}>
        <div className="pro-slider-header">
          <label htmlFor={id} className={`pro-slider-label ${isModified ? 'is-modified' : ''}`}>
            {label}
          </label>
          {stepControl ? (
            <div className="pro-slider-stepper" onDoubleClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="pro-slider-step-btn"
                data-step="-1"
                aria-label={stepControl.decrementLabel ?? `${label} −`}
                disabled={disabled || stepControl.canDecrement === false}
                onClick={() => handleStep(-1)}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 12h14" />
                </svg>
              </button>
              <span
                className={`pro-slider-value ${isModified ? 'is-modified' : ''}`}
                aria-live="off"
              >
                {formatted}
              </span>
              <button
                type="button"
                className="pro-slider-step-btn"
                data-step="1"
                aria-label={stepControl.incrementLabel ?? `${label} +`}
                disabled={disabled || stepControl.canIncrement === false}
                onClick={() => handleStep(1)}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 12h14M12 5v14" />
                </svg>
              </button>
            </div>
          ) : (
            <span
              className={`pro-slider-value ${isModified ? 'is-modified' : ''}`}
              aria-live="off"
            >
              {formatted}
            </span>
          )}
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
            disabled={disabled}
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
            onPointerCancel={(e) => {
              commitChange(parseFloat(e.currentTarget.value));
            }}
            onBlur={(e) => {
              commitChange(parseFloat(e.currentTarget.value));
            }}
            onKeyDown={stepControl ? (e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                handleStep(-1);
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                handleStep(1);
              }
            } : undefined}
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
