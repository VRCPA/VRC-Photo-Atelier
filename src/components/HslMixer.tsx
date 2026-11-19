import React, { useState } from 'react';
import { HSLColorBand, HSLSettings } from '../types/editor';
import { HSL_BANDS } from '../constants/defaults';
import { ProSlider } from './ProSlider';
import { Segmented } from './ui';
import { DictKey, useT } from '../i18n';

interface HslMixerProps {
  hsl: HSLSettings;
  onChange: (next: HSLSettings) => void;
  onCommit: (label: string) => void;
  /** 历史记录标签前缀（默认：混色器面板名） */
  labelPrefix?: string;
}

type Mode = 'hue' | 'sat' | 'lum' | 'all';
const FIELD_KEY: Record<'hue' | 'sat' | 'lum', DictKey> = { hue: 'hsl.hue', sat: 'hsl.sat', lum: 'hsl.lum' };

/** HSL / 八色混色器（全局与蒙版共用） */
const HslMixerImpl: React.FC<HslMixerProps> = ({ hsl, onChange, onCommit, labelPrefix }) => {
  const t = useT();
  const [mode, setMode] = useState<Mode>('sat');
  const [band, setBand] = useState<HSLColorBand>('orange');
  const prefix = labelPrefix ?? t('panel.hsl');
  const bandName = (k: HSLColorBand) => t(`hsl.${k}` as DictKey);

  const update = (b: HSLColorBand, field: 'hue' | 'sat' | 'lum', val: number) =>
    onChange({ ...hsl, [b]: { ...hsl[b], [field]: val } });

  return (
    <div className="hsl-mixer">
      <Segmented<Mode>
        ariaLabel={t('panel.hsl')}
        value={mode}
        onChange={setMode}
        options={[
          { id: 'hue', label: t('hsl.hue') },
          { id: 'sat', label: t('hsl.sat') },
          { id: 'lum', label: t('hsl.lum') },
          { id: 'all', label: t('hsl.single') },
        ]}
        className="panel-segmented"
      />

      {mode === 'all' ? (
        <>
          <div className="hsl-color-swatches" role="radiogroup" aria-label={t('hsl.single')}>
            {HSL_BANDS.map((b) => (
              <button
                key={b.key}
                type="button"
                role="radio"
                aria-checked={band === b.key}
                aria-label={bandName(b.key)}
                className={`hsl-swatch-dot ${band === b.key ? 'is-selected' : ''}`}
                style={{ backgroundColor: b.color }}
                onClick={() => setBand(b.key)}
                title={bandName(b.key)}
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
                    label={t('hsl.bandField', { band: bandName(band), field: t(FIELD_KEY[f]) })}
                    value={vals[f]}
                    min={-100}
                    max={100}
                    accentColor={meta.color}
                    onChange={(v) => update(band, f, v)}
                    onCommit={(lbl) => onCommit(`${prefix} ${lbl}`)}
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
              label={bandName(b.key)}
              value={hsl[b.key][mode]}
              min={-100}
              max={100}
              accentColor={b.color}
              onChange={(v) => update(b.key, mode, v)}
              onCommit={(lbl) => onCommit(`${prefix} ${t(FIELD_KEY[mode])}: ${lbl}`)}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export const HslMixer = React.memo(HslMixerImpl);
