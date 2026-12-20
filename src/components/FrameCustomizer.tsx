import { useMemo } from 'react';
import { Button, Dropdown, Input, Separator } from '@heroui/react';
import { Crosshair, Eraser, RotateCcw, Sparkles, Tag } from 'lucide-react';
import {
  buildPhotoMetaFields,
  getFrameDefinition,
  listAvailablePhotoMeta,
  readFrameFieldInput,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
  type FrameFieldSchema,
} from '../engine/frames';
import type { FrameConfig, FrameFieldState, OverlayLayer, PhotoItem } from '../types/editor';
import type { DictKey } from '../i18n';
import { useT } from '../i18n';
import { ProSlider } from './ProSlider';
import { IconButton, Tip, Toggle } from './ui';

export interface FrameCustomizerProps {
  layer: OverlayLayer;
  photo?: PhotoItem | null;
  isDisabled?: boolean;
  onChangeConfig: (next: FrameConfig | undefined, commit?: boolean) => void;
  onCommit: () => void;
}

export function FrameCustomizer({
  layer,
  photo,
  isDisabled = false,
  onChangeConfig,
  onCommit,
}: FrameCustomizerProps) {
  const t = useT();
  const def = useMemo(() => getFrameDefinition(layer.frameStyle), [layer.frameStyle]);
  const metaItems = useMemo(() => listAvailablePhotoMeta(photo), [photo]);
  const config = layer.frameConfig;

  if (!def.glass && !def.focus && !def.toggles?.length && !def.params?.length && !def.fields?.length) return null;

  const updateConfig = (patch: Partial<FrameConfig>, commit = false) => {
    onChangeConfig({ ...config, ...patch }, commit);
  };

  const updateField = (id: string, patch: Partial<FrameFieldState>, commit = false) => {
    const prevFields = config?.fields ?? {};
    const prev = prevFields[id] ?? {};
    updateConfig({ fields: { ...prevFields, [id]: { ...prev, ...patch } } }, commit);
  };

  const updateToggle = (id: string, value: boolean) => {
    const prevToggles = config?.toggles ?? {};
    updateConfig({ toggles: { ...prevToggles, [id]: value } }, true);
  };

  const updateParam = (id: string, value: number) => {
    const prevParams = config?.params ?? {};
    updateConfig({ params: { ...prevParams, [id]: value } }, false);
  };

  const handleResetToggles = () => {
    if (!config?.toggles) return;
    updateConfig({ toggles: undefined }, true);
  };

  const handleResetParams = () => {
    if (!config?.params) return;
    updateConfig({ params: undefined }, true);
  };

  const resetField = (id: string) => {
    if (!config?.fields || !(id in config.fields)) return;
    const nextFields = { ...config.fields };
    delete nextFields[id];
    updateConfig(
      { fields: Object.keys(nextFields).length > 0 ? nextFields : undefined },
      true,
    );
  };

  const handleFillPhotoMeta = () => {
    if (!def.fields?.length) return;
    const autoFields = buildPhotoMetaFields(def.fields, photo);
    if (!autoFields) return;
    updateConfig({ fields: { ...(config?.fields ?? {}), ...autoFields } }, true);
  };

  const handleResetAllFields = () => {
    if (!config?.fields) return;
    updateConfig({ fields: undefined }, true);
  };

  const handleResetFocus = () => {
    updateConfig({ focusX: undefined, focusY: undefined }, true);
  };

  const hasCustomFocus = config?.focusX !== undefined || config?.focusY !== undefined;
  const hasCustomToggles = Boolean(config?.toggles && Object.keys(config.toggles).length > 0);
  const hasCustomParams = Boolean(config?.params && Object.keys(config.params).length > 0);
  const hasCustomFields = Boolean(config?.fields && Object.keys(config.fields).length > 0);
  const focusEnabled = def.focus ? (config?.showFocus ?? (def.focus.defaultVisible ?? true)) : false;
  const canFillMeta = Boolean(def.fields?.length && buildPhotoMetaFields(def.fields, photo));

  const visibleParams = (def.params ?? []).filter((schema) => {
    if (schema.dependsOnToggle) {
      const toggleDef = def.toggles?.find((item) => item.id === schema.dependsOnToggle);
      if (!resolveFrameToggle(layer, schema.dependsOnToggle, toggleDef?.defaultValue ?? true)) {
        return false;
      }
    }
    if (schema.dependsOnField) {
      const fieldDef = def.fields?.find((item) => item.id === schema.dependsOnField);
      if (fieldDef && !readFrameFieldInput(layer, fieldDef).enabled) {
        return false;
      }
    }
    return true;
  });

  const hasTopSection = Boolean(def.glass || def.focus);
  const hasToggleSection = Boolean(def.toggles && def.toggles.length > 0);
  const hasParamSection = visibleParams.length > 0;

  return (
    <div className="frame-customizer">
      {def.glass && (
        <ProSlider
          label={t(def.glass.labelKey)}
          value={resolveGlassOpacity(def.glass, layer)}
          min={0}
          max={100}
          step={1}
          unit="%"
          defaultValue={def.glass.defaultOpacity}
          disabled={isDisabled}
          onChange={(v) => updateConfig({ glassOpacity: Math.round(v) })}
          onCommit={onCommit}
        />
      )}

      {def.focus && (
        <div className="frame-focus-section">
          <div className="frame-focus-row">
            <span className="frame-sub-label">
              <Crosshair size={13} aria-hidden="true" />
              {t('layers.frameFocus')}
            </span>
            <div className="frame-focus-actions">
              {hasCustomFocus && (
                <IconButton
                  icon={<RotateCcw size={13} />}
                  label={t('layers.frameFocusReset')}
                  isDisabled={isDisabled}
                  onPress={handleResetFocus}
                  className="frame-mini-icon-btn"
                />
              )}
              <Toggle
                isSelected={focusEnabled}
                onChange={(showFocus) => updateConfig({ showFocus }, true)}
                ariaLabel={t('layers.frameFocus')}
                isDisabled={isDisabled}
                size="sm"
              />
            </div>
          </div>
          {focusEnabled && <p className="frame-inline-hint">{t('layers.frameFocusHint')}</p>}
        </div>
      )}

      {hasToggleSection && def.toggles && (
        <>
          {hasTopSection && <Separator className="frame-customizer-sep" />}
          <div className="frame-fields-header">
            <span className="frame-sub-label">{t('layers.frameModules')}</span>
            {hasCustomToggles && (
              <IconButton
                icon={<RotateCcw size={13} />}
                label={t('layers.frameResetModules')}
                isDisabled={isDisabled}
                onPress={handleResetToggles}
                className="frame-mini-icon-btn"
              />
            )}
          </div>
          <div className="frame-toggle-list">
            {def.toggles.map((schema) => {
              const checked = resolveFrameToggle(layer, schema.id, schema.defaultValue);
              const label = t(schema.labelKey);
              return (
                <div key={schema.id} className={`frame-toggle-row ${checked ? '' : 'is-off'}`}>
                  <span className="frame-field-name">{label}</span>
                  <Toggle
                    isSelected={checked}
                    onChange={(v) => updateToggle(schema.id, v)}
                    ariaLabel={label}
                    isDisabled={isDisabled}
                    size="sm"
                  />
                </div>
              );
            })}
          </div>
        </>
      )}

      {hasParamSection && (
        <>
          {(hasTopSection || hasToggleSection) && <Separator className="frame-customizer-sep" />}
          <div className="frame-fields-header">
            <span className="frame-sub-label">{t('layers.frameControls')}</span>
            {hasCustomParams && (
              <IconButton
                icon={<RotateCcw size={13} />}
                label={t('layers.frameResetControls')}
                isDisabled={isDisabled}
                onPress={handleResetParams}
                className="frame-mini-icon-btn"
              />
            )}
          </div>
          <div className="frame-param-list">
            {visibleParams.map((schema) => (
              <ProSlider
                key={schema.id}
                label={t(schema.labelKey)}
                value={resolveFrameParam(layer, schema.id, schema.defaultValue, schema.min, schema.max)}
                min={schema.min}
                max={schema.max}
                step={schema.step ?? 1}
                unit={schema.unit ?? ''}
                defaultValue={schema.defaultValue}
                disabled={isDisabled}
                onChange={(v) => updateParam(schema.id, v)}
                onCommit={onCommit}
              />
            ))}
          </div>
        </>
      )}

      {def.fields && def.fields.length > 0 && (
        <>
          {(hasTopSection || hasToggleSection || hasParamSection) && <Separator className="frame-customizer-sep" />}
          <div className="frame-fields-header">
            <span className="frame-sub-label">{t('layers.frameElements')}</span>
            <div className="frame-fields-actions">
              {metaItems.length > 0 && (
                <Tip tip={t('layers.frameFillMetaTip')}>
                  <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={isDisabled || !canFillMeta}
                    onPress={handleFillPhotoMeta}
                    className="frame-fill-meta-btn"
                  >
                    <Sparkles size={12} aria-hidden="true" />
                    {t('layers.frameFillMeta')}
                  </Button>
                </Tip>
              )}
              {hasCustomFields && (
                <IconButton
                  icon={<RotateCcw size={13} />}
                  label={t('layers.frameResetFields')}
                  isDisabled={isDisabled}
                  onPress={handleResetAllFields}
                  className="frame-mini-icon-btn"
                />
              )}
            </div>
          </div>

          <div className="frame-field-list">
            {def.fields.map((schema) => (
              <FrameFieldRow
                key={schema.id}
                layer={layer}
                schema={schema}
                metaItems={metaItems}
                isDisabled={isDisabled}
                onUpdate={(patch, commit) => updateField(schema.id, patch, commit)}
                onReset={() => resetField(schema.id)}
                onCommit={onCommit}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function FrameFieldRow({
  layer,
  schema,
  metaItems,
  isDisabled,
  onUpdate,
  onReset,
  onCommit,
}: {
  layer: OverlayLayer;
  schema: FrameFieldSchema;
  metaItems: ReadonlyArray<{ key: string; value: string }>;
  isDisabled: boolean;
  onUpdate: (patch: Partial<FrameFieldState>, commit?: boolean) => void;
  onReset: () => void;
  onCommit: () => void;
}) {
  const t = useT();
  const { enabled, text } = readFrameFieldInput(layer, schema);
  const label = t(schema.labelKey);

  return (
    <div className={`frame-field-row ${enabled ? '' : 'is-off'}`}>
      <div className="frame-field-head">
        <span className="frame-field-name">{label}</span>
        <Toggle
          isSelected={enabled}
          onChange={(v) => onUpdate({ enabled: v }, true)}
          ariaLabel={label}
          isDisabled={isDisabled}
          size="sm"
        />
      </div>

      {enabled && (
        <div className="frame-field-controls">
          <Input
            aria-label={label}
            value={text}
            placeholder={schema.defaultText || label}
            maxLength={120}
            disabled={isDisabled}
            className="vrcpa-input frame-field-input"
            onChange={(e) => onUpdate({ text: e.target.value, enabled: true })}
            onBlur={onCommit}
          />
          <Dropdown>
            <Tip tip={t('layers.frameMetaPick')}>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                isDisabled={isDisabled}
                aria-label={`${label}: ${t('layers.frameMetaPick')}`}
                className="frame-meta-trigger"
              >
                <Tag size={13} aria-hidden="true" />
              </Button>
            </Tip>
            <Dropdown.Popover placement="bottom end" className="frame-meta-popover">
              <Dropdown.Menu
                aria-label={t('layers.frameMetaPick')}
                disabledKeys={metaItems.length ? [] : ['empty']}
                onAction={(key) => {
                  const id = String(key);
                  if (id === 'reset') {
                    onReset();
                  } else if (id === 'clear') {
                    onUpdate({ text: '', enabled: true }, true);
                  } else if (id.startsWith('meta:')) {
                    const metaKey = id.slice(5);
                    const hit = metaItems.find((m) => m.key === metaKey);
                    if (hit) onUpdate({ text: hit.value, enabled: true }, true);
                  }
                }}
              >
                {metaItems.length > 0 ? (
                  metaItems.map((m) => (
                    <Dropdown.Item
                      key={`meta:${m.key}`}
                      id={`meta:${m.key}`}
                      textValue={`${t(`layers.frameMeta.${m.key}` as DictKey)} ${m.value}`}
                      className="frame-meta-item"
                    >
                      <span className="frame-meta-item-key">
                        {t(`layers.frameMeta.${m.key}` as DictKey)}
                      </span>
                      <span className="frame-meta-item-val">{m.value}</span>
                    </Dropdown.Item>
                  ))
                ) : (
                  <Dropdown.Item id="empty" textValue={t('layers.frameMetaNone')}>
                    {t('layers.frameMetaNone')}
                  </Dropdown.Item>
                )}
                <Dropdown.Item id="reset" textValue={t('layers.frameFieldReset')}>
                  <RotateCcw size={13} aria-hidden="true" />
                  {t('layers.frameFieldReset')}
                </Dropdown.Item>
                <Dropdown.Item id="clear" textValue={t('layers.frameFieldClear')}>
                  <Eraser size={13} aria-hidden="true" />
                  {t('layers.frameFieldClear')}
                </Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown>
        </div>
      )}
    </div>
  );
}
