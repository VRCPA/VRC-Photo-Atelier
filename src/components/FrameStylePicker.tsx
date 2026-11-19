import { memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Chip, ScrollShadow, Tabs, ToggleButton, ToggleButtonGroup } from '@heroui/react';
import type { Key } from '@heroui/react';
import { RotateCcw } from 'lucide-react';
import {
  FRAME_CATEGORIES,
  drawFrame,
  getFrameDefinition,
  getFramesByCategory,
  type FrameDefinition,
} from '../engine/frames';
import { createOverlay } from '../engine/overlays';
import type { FrameCategory, FrameStyle } from '../types/editor';
import { useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';
import { IconButton } from './ui';

type FilterTab = 'all' | FrameCategory;

const THUMB_W = 240;
const THUMB_H = 165;
const THUMB_LINE = THUMB_H * 0.02;

const FrameThumbnail = memo(function FrameThumbnail({ def }: { def: FrameDefinition }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, THUMB_W, THUMB_H);
    drawFrame(
      ctx,
      THUMB_W,
      THUMB_H,
      { ...createOverlay('frame', ''), frameStyle: def.id, ...def.palette },
      THUMB_LINE,
    );
  }, [def]);

  return (
    <span className="frame-thumb-stage" data-tone={def.previewTone} aria-hidden="true">
      <canvas ref={canvasRef} width={THUMB_W} height={THUMB_H} aria-hidden="true" />
    </span>
  );
});

export interface FrameStylePickerProps {
  value: FrameStyle;
  stroke: string;
  fill: string;
  isDisabled?: boolean;
  onSelect: (style: FrameStyle, palette: { stroke: string; fill: string }) => void;
  onResetPalette: (palette: { stroke: string; fill: string }) => void;
}

export function FrameStylePicker({
  value,
  stroke,
  fill,
  isDisabled = false,
  onSelect,
  onResetPalette,
}: FrameStylePickerProps) {
  const t = useT();
  const headingId = useId();
  const [category, setCategory] = useState<FilterTab>('all');

  const activeDef = useMemo(() => getFrameDefinition(value), [value]);
  const visibleFrames = useMemo(() => getFramesByCategory(category), [category]);

  const isCustomPalette =
    stroke.toLowerCase() !== activeDef.palette.stroke.toLowerCase() ||
    fill.toLowerCase() !== activeDef.palette.fill.toLowerCase();

  const handleCategoryChange = (key: Key) => {
    const next = String(key) as FilterTab;
    if (next === 'all' || FRAME_CATEGORIES.some((c) => c.id === next)) {
      setCategory(next);
    }
  };

  const handleSelectFrame = (keys: Set<Key>) => {
    const selectedKey = [...keys][0];
    if (selectedKey === undefined) return;
    const def = getFrameDefinition(String(selectedKey) as FrameStyle);
    onSelect(def.id, { ...def.palette });
  };

  return (
    <div className="frame-picker" {...guideAnchor('layers-frames')}>
      <div className="frame-picker-header">
        <div className="frame-picker-title-row">
          <span id={headingId} className="frame-picker-title">
            {t('layers.frameStyles')}
          </span>
          <Chip size="sm" variant="soft" className="frame-active-chip">
            {t(activeDef.labelKey)}
          </Chip>
        </div>
        {isCustomPalette && (
          <IconButton
            icon={<RotateCcw size={13} />}
            label={t('layers.frameResetPalette')}
            isDisabled={isDisabled}
            onPress={() => onResetPalette({ ...activeDef.palette })}
            className="frame-reset-palette-btn"
          />
        )}
      </div>

      <Tabs
        selectedKey={category}
        onSelectionChange={handleCategoryChange}
        isDisabled={isDisabled}
        className="frame-category-tabs"
      >
        <Tabs.ListContainer>
          <Tabs.List aria-label={t('layers.frameStyles')}>
            <Tabs.Tab id="all">
              {t('layers.framesAll')}
              <Tabs.Indicator />
            </Tabs.Tab>
            {FRAME_CATEGORIES.map((cat) => (
              <Tabs.Tab key={cat.id} id={cat.id}>
                {t(cat.labelKey)}
                <Tabs.Indicator />
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs.ListContainer>
      </Tabs>

      <ScrollShadow size={22} className="frame-presets-scroll">
        <ToggleButtonGroup
          isDetached
          selectionMode="single"
          disallowEmptySelection
          isDisabled={isDisabled}
          aria-labelledby={headingId}
          selectedKeys={new Set<Key>([activeDef.id])}
          onSelectionChange={handleSelectFrame}
          className="frame-presets"
        >
          {visibleFrames.map((def) => (
            <ToggleButton key={def.id} id={def.id} className="frame-preset">
              <FrameThumbnail def={def} />
              <span className="frame-preset-label">{t(def.labelKey)}</span>
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
      </ScrollShadow>
    </div>
  );
}
