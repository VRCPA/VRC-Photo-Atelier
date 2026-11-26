import React from 'react';
import { ProSlider } from '../ProSlider';

/**
 * 推流页滑块：控件永远不隐藏。
 * - value 为 null（读不到）：显示「—」，滑轨没有把手；
 * - disabled：变灰并禁止操作，原因由调用方写在旁边（不只靠悬停提示）。
 */
export function LiveSlider({ label, value, disabled, ...rest }: {
  label: string;
  value: number | null;
  disabled?: boolean;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  formatValue?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  if (value === null) {
    return (
      <div className="pro-slider-row livecam-slider-na" aria-disabled>
        <div className="pro-slider-header">
          <span className="pro-slider-label">{label}</span>
          <span className="pro-slider-value">—</span>
        </div>
        <div className="pro-slider-track-wrap"><span className="livecam-na-track" /></div>
      </div>
    );
  }
  return (
    <div className="livecam-slider" data-disabled={disabled || undefined} aria-disabled={disabled || undefined} inert={disabled || undefined}>
      <ProSlider label={label} value={value} {...rest} />
    </div>
  );
}

export const MemoLiveSlider = React.memo(LiveSlider);
