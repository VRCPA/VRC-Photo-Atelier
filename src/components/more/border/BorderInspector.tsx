import { useEffect, useMemo, useRef } from 'react';
import { Button, ToggleButton, ToggleButtonGroup, type Key } from '@heroui/react';
import { ImagePlus, Maximize2, Wand2 } from 'lucide-react';
import { formatBorderDate } from '../../../borders/meta';
import { resolveStyleOptions } from '../../../borders/options';
import { isSlotHidden, resolveTemplate, slotTemplate } from '../../../borders/template';
import type {
  BorderMetaValues,
  BorderOptionSchema,
  BorderOptionValue,
  BorderSlotSchema,
  BorderStyleDef,
  BorderStyleState,
  CanvasRatio,
  DateFormat,
  StampAnchor,
  StampShape,
  StampState,
} from '../../../borders/types';
import { guideAnchor } from '../../../guide/anchors';
import { useT } from '../../../i18n';
import type { PhotoItem } from '../../../types/editor';
import { NumberSlider, Segmented, SelectField, SettingRow, Tip, Toggle } from '../../ui';
import { SlotField } from './SlotField';

export interface BorderInspectorProps {
  photo: PhotoItem | null;
  meta: BorderMetaValues;
  style: BorderStyleDef;
  state: BorderStyleState;
  resolvedTexts: Readonly<Record<string, string>>;
  ratio: CanvasRatio;
  dateFormat: DateFormat;
  stamp: StampState;
  stampEnabled: boolean;
  onPickPhoto: () => void;
  onSlotChange: (slotId: string, patch: { template?: string; hidden?: boolean }) => void;
  onResetSlots: () => void;
  onOptionChange: (id: string, value: BorderOptionValue) => void;
  onRatioChange: (ratio: CanvasRatio) => void;
  onDateFormatChange: (f: DateFormat) => void;
  onStampChange: (patch: Partial<StampState>) => void;
}

const DATE_FORMATS: readonly DateFormat[] = ['dot', 'dash', 'slash', 'cjk'];
const RATIO_PRESETS: readonly { id: Exclude<CanvasRatio, 'auto'>; w: number; h: number }[] = [
  { id: '1:1', w: 12, h: 12 },
  { id: '4:5', w: 10, h: 13 },
  { id: '3:4', w: 9, h: 12 },
  { id: '9:16', w: 8, h: 14 },
  { id: '16:9', w: 15, h: 9 },
];
const STAMP_SWATCHES = ['#b8403a', '#2f5d8a', '#3f7a4f', '#6b4fa0', '#1d1d1f'] as const;
const STAMP_RING_SCHEMA: BorderSlotSchema = {
  id: 'stampRing',
  labelKey: 'border.stamp.ring',
  defaultTemplate: '{world}',
};
const STAMP_CENTER_SCHEMA: BorderSlotSchema = {
  id: 'stampCenter',
  labelKey: 'border.stamp.center',
  defaultTemplate: '{date}',
};

function ColorControl({
  label,
  value,
  swatches,
  onChange,
}: {
  label: string;
  value: string;
  swatches: readonly string[];
  onChange: (hex: string) => void;
}) {
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<string | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
  }, []);

  const onPickerChange = (hex: string) => {
    pendingRef.current = hex;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const next = pendingRef.current;
      pendingRef.current = null;
      if (next !== null) onChangeRef.current(next);
    });
  };

  const normalized = value.toLowerCase();
  return (
    <div className="border-option">
      <span className="border-option-label">{label}</span>
      <div className="border-swatches" role="radiogroup" aria-label={label}>
        {swatches.map(c => {
          const selected = normalized === c.toLowerCase();
          return (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={selected}
              className="border-swatch"
              data-selected={selected || undefined}
              style={{ ['--swatch' as string]: c }}
              title={c}
              onClick={() => onChange(c)}
            />
          );
        })}
        <label className="border-swatch border-swatch-custom" title={value}>
          <input
            type="color"
            value={value}
            onChange={e => onPickerChange(e.target.value)}
            aria-label={label}
          />
        </label>
      </div>
    </div>
  );
}

function OptionControl({
  option,
  value,
  onChange,
}: {
  option: BorderOptionSchema;
  value: BorderOptionValue;
  onChange: (value: BorderOptionValue) => void;
}) {
  const t = useT();
  const label = t(option.labelKey);
  switch (option.kind) {
    case 'color':
      return (
        <ColorControl
          label={label}
          value={String(value)}
          swatches={option.swatches}
          onChange={onChange}
        />
      );
    case 'toggle':
      return (
        <SettingRow label={label}>
          <Toggle isSelected={Boolean(value)} onChange={onChange} ariaLabel={label} />
        </SettingRow>
      );
    case 'choice':
      if (option.choices.length <= 4) {
        return (
          <div className="border-option">
            <span className="border-option-label">{label}</span>
            <Segmented
              ariaLabel={label}
              value={String(value)}
              onChange={onChange}
              options={option.choices.map(c => ({ id: c.id, label: t(c.labelKey) }))}
            />
          </div>
        );
      }
      return (
        <SelectField
          label={label}
          value={String(value)}
          onChange={onChange}
          options={option.choices.map(c => ({ id: c.id, label: t(c.labelKey) }))}
        />
      );
    case 'range':
      return (
        <NumberSlider
          label={label}
          value={Number(value)}
          min={option.min}
          max={option.max}
          step={option.step}
          unit={option.unit ?? ''}
          onChange={onChange}
          onCommit={() => {}}
        />
      );
  }
}

export function BorderInspector({
  photo,
  meta,
  style,
  state,
  resolvedTexts,
  ratio,
  dateFormat,
  stamp,
  stampEnabled,
  onPickPhoto,
  onSlotChange,
  onResetSlots,
  onOptionChange,
  onRatioChange,
  onDateFormatChange,
  onStampChange,
}: BorderInspectorProps) {
  const t = useT();
  const resolvedOptions = useMemo(() => resolveStyleOptions(style, state), [style, state]);
  const today = useMemo(() => new Date(), []);
  const dateFormatOptions = useMemo(
    () => DATE_FORMATS.map(fmt => ({ id: fmt, label: formatBorderDate(today, fmt) })),
    [today],
  );
  const stampRingResolved = useMemo(() => resolveTemplate(stamp.ringTemplate, meta), [stamp.ringTemplate, meta]);
  const stampCenterResolved = useMemo(() => resolveTemplate(stamp.centerTemplate, meta), [stamp.centerTemplate, meta]);
  const stampAnchor: StampAnchor = stamp.anchor ?? style.stamp.defaultAnchor;

  return (
    <div className="border-inspector">
      {/* 1 照片 */}
      <section className="border-section" {...guideAnchor('border-inspector-photo')}>
        <h3 className="border-section-title">{t('border.section.photo')}</h3>
        {photo ? (
          <div className="border-photo-card">
            <img src={photo.thumbUrl || photo.url} alt="" draggable={false} />
            <div className="border-photo-info">
              <strong>{meta.world || photo.name}</strong>
              <span>{[meta.author, meta.datetime].filter(Boolean).join(' · ')}</span>
            </div>
            <Button size="sm" variant="secondary" onPress={onPickPhoto}>{t('border.changePhoto')}</Button>
          </div>
        ) : (
          <Button variant="primary" fullWidth onPress={onPickPhoto}>
            <ImagePlus size={16} />{t('border.pickPhoto')}
          </Button>
        )}
        {photo && !meta.world && !meta.author && !meta.camera && !meta.exposure && (
          <p className="border-hint is-warning">{t('border.noMeta')}</p>
        )}
      </section>

      {/* 2 文字 */}
      <section className="border-section" {...guideAnchor('border-inspector-text')}>
        <div className="border-section-head">
          <h3 className="border-section-title">{t('border.section.text')}</h3>
          <Tip tip={t('border.autoFillHint')}>
            <Button
              {...guideAnchor('border-autofill')}
              size="sm"
              variant="ghost"
              onPress={onResetSlots}
              isDisabled={!photo}
            >
              <Wand2 size={14} />{t('border.autoFill')}
            </Button>
          </Tip>
        </div>
        {style.slots.map(s => (
          <SlotField
            key={`${style.id}:${s.id}`}
            schema={s}
            template={slotTemplate(s, state)}
            hidden={isSlotHidden(s, state)}
            resolved={resolvedTexts[s.id] ?? ''}
            meta={meta}
            onTemplate={tpl => onSlotChange(s.id, { template: tpl })}
            onHidden={h => onSlotChange(s.id, { hidden: h })}
          />
        ))}
        <SelectField
          label={t('border.dateFormat')}
          value={dateFormat}
          onChange={onDateFormatChange}
          options={dateFormatOptions}
        />
      </section>

      {/* 3 样式（style.options 为空时整个分区不渲染） */}
      {style.options.length > 0 && (
        <section className="border-section">
          <h3 className="border-section-title">{t('border.section.style')}</h3>
          {style.options.map(o => (
            <OptionControl
              key={o.id}
              option={o}
              value={resolvedOptions[o.id]}
              onChange={v => onOptionChange(o.id, v)}
            />
          ))}
        </section>
      )}

      {/* 4 画布 */}
      <section className="border-section">
        <h3 className="border-section-title">{t('border.section.canvas')}</h3>
        <ToggleButtonGroup
          className="border-ratio-grid"
          aria-label={t('border.ratio')}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set<Key>([ratio])}
          onSelectionChange={keys => {
            const k = [...keys][0];
            if (k !== undefined) onRatioChange(String(k) as CanvasRatio);
          }}
        >
          <ToggleButton id="auto" className="border-ratio-tile is-auto">
            <Maximize2 size={13} aria-hidden />
            <span>{t('border.ratio.auto')}</span>
          </ToggleButton>
          {RATIO_PRESETS.map(p => (
            <ToggleButton key={p.id} id={p.id} className="border-ratio-tile">
              <span className="border-ratio-glyph-wrap" aria-hidden>
                <span className="border-ratio-glyph" style={{ width: p.w, height: p.h }} />
              </span>
              <span className="border-ratio-label">{p.id}</span>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </section>

      {/* 5 世界纪念章 */}
      <section className="border-section" {...guideAnchor('border-stamp')}>
        <div className="border-section-head">
          <h3 className="border-section-title">{t('border.section.stamp')}</h3>
          <Toggle
            isSelected={stampEnabled}
            onChange={v => onStampChange({ enabled: v })}
            ariaLabel={t('border.stamp.enable')}
          />
        </div>
        {stampEnabled && (
          <div className="border-stamp-fields">
            <div className="border-option">
              <span className="border-option-label">{t('border.stamp.shape')}</span>
              <Segmented<StampShape>
                ariaLabel={t('border.stamp.shape')}
                value={stamp.shape}
                onChange={shape => onStampChange({ shape })}
                options={[
                  { id: 'circle', label: t('border.stamp.shape.circle') },
                  { id: 'oval', label: t('border.stamp.shape.oval') },
                  { id: 'hex', label: t('border.stamp.shape.hex') },
                ]}
              />
            </div>
            <div className="border-option">
              <span className="border-option-label">{t('border.stamp.anchor')}</span>
              <Segmented<StampAnchor>
                ariaLabel={t('border.stamp.anchor')}
                value={stampAnchor}
                onChange={anchor => onStampChange({ anchor })}
                options={[
                  { id: 'tl', label: t('border.stamp.anchor.tl') },
                  { id: 'tr', label: t('border.stamp.anchor.tr') },
                  { id: 'bl', label: t('border.stamp.anchor.bl') },
                  { id: 'br', label: t('border.stamp.anchor.br') },
                ]}
              />
            </div>
            <NumberSlider
              label={t('border.stamp.size')}
              value={stamp.size}
              min={50}
              max={160}
              step={1}
              unit="%"
              onChange={size => onStampChange({ size })}
              onCommit={() => {}}
            />
            <NumberSlider
              label={t('border.stamp.rotation')}
              value={stamp.rotation}
              min={-30}
              max={30}
              step={1}
              unit="°"
              onChange={rotation => onStampChange({ rotation })}
              onCommit={() => {}}
            />
            <ColorControl
              label={t('border.stamp.color')}
              value={stamp.color}
              swatches={STAMP_SWATCHES}
              onChange={color => onStampChange({ color })}
            />
            <SlotField
              schema={STAMP_RING_SCHEMA}
              template={stamp.ringTemplate}
              resolved={stampRingResolved}
              meta={meta}
              onTemplate={ringTemplate => onStampChange({ ringTemplate })}
            />
            <SlotField
              schema={STAMP_CENTER_SCHEMA}
              template={stamp.centerTemplate}
              resolved={stampCenterResolved}
              meta={meta}
              onTemplate={centerTemplate => onStampChange({ centerTemplate })}
            />
          </div>
        )}
      </section>
    </div>
  );
}
