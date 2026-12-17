import React, { useEffect, useRef, useState } from 'react';
import { Button, Input, Label, Radio, RadioGroup, TextField } from '@heroui/react';
import { FolderOpen } from 'lucide-react';
import type { ExportSettings } from '../settings/settings';
import { buildExportName, isXPreset, withXPreset } from '../export/exportUtils';
import { ProSlider } from './ProSlider';
import { Segmented, SelectField, Toggle } from './ui';
import { useT } from '../i18n';

interface Props {
  value: ExportSettings;
  onChange: (patch: Partial<ExportSettings>) => void;
  /** 桌面版才有导出位置 / 重名处理 */
  isDesktop: boolean;
  workspace: string | null;
  onBrowseDir?: () => void;
  /** 用于命名示例 */
  sampleName?: string;
  /** 隐藏内置 [自定义 | X] 预设行（ExportModal 统一在顶部展示四模式分段时使用） */
  hidePresetRow?: boolean;
  /** 'video' 模式下仅显示位置、命名与后期处理，隐藏图像格式/缩放/水印 */
  mediaKind?: 'image' | 'video';
  /** 命名示例扩展名覆盖（如 'mp4'） */
  extOverride?: string;
}

const Field: React.FC<{ label: string; value: string; onChange: (v: string) => void; type?: string; disabled?: boolean; className?: string }> = ({
  label,
  value,
  onChange,
  type = 'text',
  disabled,
  className = '',
}) => (
  <TextField className={`vrcpa-field ${className}`} value={value} onChange={onChange} type={type} isDisabled={disabled}>
    <Label>{label}</Label>
    <Input />
  </TextField>
);

const NumField: React.FC<{
  label: string;
  value: number;
  min?: number;
  max?: number;
  integer?: boolean;
  disabled?: boolean;
  className?: string;
  onCommit: (v: number) => void;
}> = ({ label, value, min, max, integer = false, disabled, className = '', onCommit }) => {
  const [text, setText] = useState(String(value));
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) setText(String(value));
  }, [value]);

  const commit = () => {
    const raw = text.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    let next = integer ? Math.round(parsed) : parsed;
    if (min !== undefined) next = Math.max(min, next);
    if (max !== undefined) next = Math.min(max, next);
    setText(String(next));
    if (next !== value) onCommit(next);
  };

  return (
    <TextField className={`vrcpa-field ${className}`} value={text} onChange={setText} type="number" isDisabled={disabled}>
      <Label>{label}</Label>
      <Input
        onFocus={() => { focusedRef.current = true; }}
        onBlur={() => { focusedRef.current = false; commit(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setText(String(value));
            e.currentTarget.blur();
          }
        }}
      />
    </TextField>
  );
};

/** 导出参数表单（导出窗口与“默认导出”设置页共用） */
export const ExportSettingsForm: React.FC<Props> = ({
  value: s,
  onChange,
  isDesktop,
  workspace,
  onBrowseDir,
  sampleName = 'IMG_0001.ARW',
  hidePresetRow = false,
  mediaKind = 'image',
  extOverride,
}) => {
  const t = useT();
  const sep = workspace?.includes('/') ? '/' : '\\';
  const targetDir =
    s.location === 'custom'
      ? s.customDir
        ? s.customDir + (s.useSubfolder && s.subfolder ? `${sep}${s.subfolder}` : '')
        : t('export.noFolder')
      : s.location === 'workspace'
        ? (workspace ?? '…') + (s.useSubfolder && s.subfolder ? `${sep}${s.subfolder}` : '')
        : null;

  const preset = isXPreset(s) ? 'x' : 'custom';

  return (
    <div className="export-form">
      {!hidePresetRow && (
        <div className="export-preset-row">
          <span className="export-preset-label">{t('export.preset')}</span>
          <Segmented<'custom' | 'x'>
            ariaLabel={t('export.preset')}
            value={preset}
            fullWidth={false}
            onChange={(v) => {
              if (v === 'x') onChange(withXPreset(s));
              else if (preset === 'x') onChange({ resizeEnabled: false, maxFileMB: 0 });
            }}
            options={[
              { id: 'custom', label: t('export.presetCustom') },
              { id: 'x', label: t('export.presetX') },
            ]}
          />
        </div>
      )}

      {isDesktop && (
        <section className="form-section">
          <h4 className="form-section-title">{t('export.location')}</h4>
          <RadioGroup
            aria-label={t('export.location')}
            value={s.location}
            onChange={(v) => onChange({ location: v as ExportSettings['location'] })}
            orientation="horizontal"
            className="vrcpa-radio-row"
          >
            {(
              [
                ['workspace', 'export.locWorkspace'],
                ['custom', 'export.locCustom'],
                ['ask', 'export.locAsk'],
              ] as const
            ).map(([v, k]) => (
              <Radio key={v} value={v}>
                <Radio.Content>
                  <Radio.Control>
                    <Radio.Indicator />
                  </Radio.Control>
                  {t(k)}
                </Radio.Content>
              </Radio>
            ))}
          </RadioGroup>

          {s.location === 'custom' && (
            <div className="dir-picker">
              <span className={`dir-path ${s.customDir ? '' : 'is-empty'}`} title={s.customDir}>
                {s.customDir || t('export.noFolder')}
              </span>
              <Button size="sm" variant="secondary" onPress={onBrowseDir}>
                <FolderOpen size={14} /> {t('common.browse')}
              </Button>
            </div>
          )}

          {s.location !== 'ask' && (
            <div className="form-grid">
              <div className="form-inline">
                <Toggle isSelected={s.useSubfolder} onChange={(useSubfolder) => onChange({ useSubfolder })} label={t('export.subfolder')} />
              </div>
              <Field
                label={t('export.subfolderName')}
                value={s.subfolder}
                disabled={!s.useSubfolder}
                onChange={(subfolder) => onChange({ subfolder })}
              />
              <SelectField
                label={t('export.conflict')}
                value={s.conflict}
                onChange={(conflict) => onChange({ conflict })}
                options={[
                  { id: 'rename', label: t('export.conflictRename') },
                  { id: 'ask', label: t('export.conflictAsk') },
                  { id: 'overwrite', label: t('export.conflictOverwrite') },
                  { id: 'skip', label: t('export.conflictSkip') },
                ]}
              />
            </div>
          )}
          {targetDir && (
            <div className="form-hint mono" title={targetDir}>
              {targetDir}
            </div>
          )}
        </section>
      )}

      <section className="form-section">
        <h4 className="form-section-title">{t('export.naming')}</h4>
        <div className="form-grid">
          <SelectField
            label={t('export.naming')}
            ariaLabel={t('export.naming')}
            value={s.naming}
            onChange={(naming) => onChange({ naming })}
            options={[
              { id: 'suffix', label: t('export.namingSuffix') },
              { id: 'original', label: t('export.namingOriginal') },
              { id: 'date', label: t('export.namingDate') },
              { id: 'custom', label: t('export.namingCustom') },
            ]}
          />
          {s.naming === 'suffix' && <Field label={t('export.suffix')} value={s.suffix} onChange={(suffix) => onChange({ suffix })} />}
          {s.naming === 'custom' && (
            <>
              <Field label={t('export.customText')} value={s.customText} onChange={(customText) => onChange({ customText })} />
              <NumField
                label={t('export.startNumber')}
                value={s.startNumber}
                min={0}
                integer
                onCommit={(startNumber) => onChange({ startNumber })}
              />
            </>
          )}
        </div>
        <div className="form-hint mono">{t('export.example', { name: buildExportName(s, sampleName, new Date(), extOverride) })}</div>
      </section>

      {mediaKind === 'image' && (
      <>
      <section className="form-section">
        <h4 className="form-section-title">{t('export.fileSettings')}</h4>
        <div className="form-grid">
          <SelectField
            label={t('export.format')}
            value={s.format}
            onChange={(format) => onChange({ format })}
            options={[
              { id: 'jpeg', label: t('export.jpeg') },
              { id: 'png', label: t('export.png') },
              { id: 'webp', label: t('export.webp') },
            ]}
          />
          <div className="form-static">{t('export.colorSpace')}</div>
          <div className="form-inline">
            <Toggle
              isSelected={s.maxFileMB > 0}
              isDisabled={s.format === 'png'}
              onChange={(on) => onChange({ maxFileMB: on ? 5 : 0 })}
              label={t('export.maxSize')}
            />
          </div>
          <NumField
            label={t('export.maxSizeValue')}
            disabled={s.maxFileMB <= 0 || s.format === 'png'}
            value={s.maxFileMB || 5}
            min={0.5}
            max={100}
            onCommit={(maxFileMB) => onChange({ maxFileMB })}
          />
        </div>
        {s.format !== 'png' && (
          <ProSlider label={t('export.quality')} value={s.quality} min={1} max={100} defaultValue={92} onChange={(quality) => onChange({ quality })} />
        )}
      </section>

      <section className="form-section">
        <h4 className="form-section-title">{t('export.sizing')}</h4>
        <div className="form-grid">
          <div className="form-inline">
            <Toggle isSelected={s.resizeEnabled} onChange={(resizeEnabled) => onChange({ resizeEnabled })} label={t('export.resize')} />
          </div>
          <SelectField
            ariaLabel={t('export.resize')}
            label={t('export.resize')}
            value={s.resizeMode}
            isDisabled={!s.resizeEnabled}
            onChange={(resizeMode) => onChange({ resizeMode })}
            options={[
              { id: 'long', label: t('export.resizeLong') },
              { id: 'short', label: t('export.resizeShort') },
              { id: 'width', label: t('export.resizeWidth') },
              { id: 'height', label: t('export.resizeHeight') },
              { id: 'percent', label: t('export.resizePercent') },
            ]}
          />
          <NumField
            label={s.resizeMode === 'percent' ? '%' : t('export.pixels')}
            disabled={!s.resizeEnabled}
            value={s.resizeValue}
            min={1}
            integer
            onCommit={(resizeValue) => onChange({ resizeValue })}
          />
          <div className="form-inline">
            <Toggle
              isSelected={s.dontEnlarge}
              isDisabled={!s.resizeEnabled}
              onChange={(dontEnlarge) => onChange({ dontEnlarge })}
              label={t('export.dontEnlarge')}
            />
          </div>
        </div>
      </section>

      <section className="form-section">
        <h4 className="form-section-title">{t('export.watermark')}</h4>
        <div className="form-grid">
          <div className="form-inline">
            <Toggle isSelected={s.watermarkEnabled} onChange={(watermarkEnabled) => onChange({ watermarkEnabled })} label={t('export.watermarkOn')} />
          </div>
          <SelectField
            label={t('export.watermarkPos')}
            value={s.watermarkPos}
            isDisabled={!s.watermarkEnabled}
            onChange={(watermarkPos) => onChange({ watermarkPos })}
            options={[
              { id: 'bottom-right', label: t('export.posBR') },
              { id: 'bottom-center', label: t('export.posBC') },
              { id: 'bottom-left', label: t('export.posBL') },
            ]}
          />
          <Field
            className="span-2"
            label={t('export.watermarkText')}
            value={s.watermarkText}
            disabled={!s.watermarkEnabled}
            onChange={(watermarkText) => onChange({ watermarkText })}
          />
        </div>
        {s.watermarkEnabled && <div className="form-hint">{t('export.tokens')}</div>}
        {s.watermarkEnabled && (
          <>
            <ProSlider
              label={t('export.watermarkSize')}
              value={s.watermarkSize}
              min={1}
              max={10}
              step={0.5}
              defaultValue={3}
              formatValue={(v) => `${v.toFixed(1)}%`}
              onChange={(watermarkSize) => onChange({ watermarkSize })}
            />
            <ProSlider
              label={t('export.watermarkOpacity')}
              value={s.watermarkOpacity}
              min={0}
              max={100}
              defaultValue={80}
              unit="%"
              onChange={(watermarkOpacity) => onChange({ watermarkOpacity })}
            />
          </>
        )}
      </section>
      </>
      )}

      {isDesktop && (
        <section className="form-section">
          <h4 className="form-section-title">{t('export.post')}</h4>
          <div className="form-grid">
            <SelectField
              label={t('export.after')}
              value={s.afterExport}
              onChange={(afterExport) => onChange({ afterExport })}
              options={[
                { id: 'none', label: t('export.afterNothing') },
                { id: 'reveal', label: t('export.afterReveal') },
              ]}
            />
          </div>
        </section>
      )}
    </div>
  );
};
