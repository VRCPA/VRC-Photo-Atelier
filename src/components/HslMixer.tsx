import React, { useState } from 'react';
import { HSLColorBand, HSLSettings } from '../types/editor';
import { HSL_BANDS } from '../constants/defaults';
import { ProSlider } from './ProSlider';

interface HslMixerProps {
  hsl: HSLSettings;
  onChange: (next: HSLSettings) => void;
  onCommit: (label: string) => void;
  /** 历史记录标签前缀 */
  labelPrefix?: string;
}

/** HSL / 八色混色器（全局与蒙版共用） */
export const HslMixer: React.FC<HslMixerProps> = ({ hsl, onChange, onCommit, labelPrefix = 'HSL' }) => {
  const [mode, setMode] = useState<'hue' | 'sat' | 'lum' | 'all'>('sat');
  const [band, setBand] = useState<HSLColorBand>('orange');

  const update = (b: HSLColorBand, field: 'hue' | 'sat' | 'lum', val: number) =>
    onChange({ ...hsl, [b]: { ...hsl[b], [field]: val } });

  const modeName = mode === 'hue' ? '色相' : mode === 'sat' ? '饱和度' : '明亮度';

  return (
    <div className="hsl-mixer">
      <div className="channel-pills">
        {(
          [
            { key: 'hue', label: '色相' },
            { key: 'sat', label: '饱和度' },
            { key: 'lum', label: '明亮度' },
            { key: 'all', label: '单色' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={`channel-pill ${mode === tab.key ? 'is-active' : ''}`}
            onClick={() => setMode(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {mode === 'all' ? (
        <>
          <div className="hsl-color-swatches">
            {HSL_BANDS.map((b) => (
              <button
                key={b.key}
                type="button"
                className={`hsl-swatch-dot ${band === b.key ? 'is-selected' : ''}`}
                style={{ backgroundColor: b.color }}
                onClick={() => setBand(b.key)}
                title={b.label}
              />
            ))}
          </div>
          {(() => {
            const meta = HSL_BANDS.find((b) => b.key === band)!;
            const vals = hsl[band];
            return (
              <div className="single-band-editor">
                {(['hue', 'sat', 'lum'] as const).map((f) => (
                  <ProSlider
                    key={f}
                    label={`${meta.label}色 · ${f === 'hue' ? '色相' : f === 'sat' ? '饱和度' : '明亮度'}`}
                    value={vals[f]}
                    min={-100}
                    max={100}
                    accentColor={meta.color}
                    onChange={(v) => update(band, f, v)}
                    onCommit={(lbl) => onCommit(`${labelPrefix} ${lbl}`)}
                  />
                ))}
              </div>
            );
          })()}
        </>
      ) : (
        <div className="hsl-sliders-stack">
          {HSL_BANDS.map((b) => (
            <ProSlider
              key={`${b.key}-${mode}`}
              label={`${b.label} (${b.short})`}
              value={hsl[b.key][mode]}
              min={-100}
              max={100}
              accentColor={b.color}
              onChange={(v) => update(b.key, mode, v)}
              onCommit={(lbl) => onCommit(`${labelPrefix} ${modeName}: ${lbl}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
};
