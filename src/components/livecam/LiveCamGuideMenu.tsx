import { Button, Popover } from '@heroui/react';
import { ChevronDown, FlipHorizontal2, Grid3x3, RotateCw } from 'lucide-react';
import { useT, type DictKey } from '../../i18n';
import { guideStrokes, strokePath } from '../../livecam/guides';
import {
  LIVE_GUIDE_ASPECTS, LIVE_GUIDE_STYLES, type LiveGuideColor, type LiveGuideSettings, type LiveGuideStyle,
} from '../../settings/settings';
import { ProSlider } from '../ProSlider';
import { IconButton, Segmented, Tip, Toggle } from '../ui';

const THUMB_W = 64;
const THUMB_H = 36;
const ORIENTED: LiveGuideStyle[] = ['spiral', 'triangle'];

function Thumb({ style, orientation, flip }: { style: LiveGuideStyle; orientation: number; flip: boolean }) {
  const strokes = guideStrokes(style, THUMB_W, THUMB_H, orientation, flip);
  return (
    <svg className="livecam-gthumb" viewBox={`0 0 ${THUMB_W} ${THUMB_H}`} aria-hidden>
      {strokes.map((s, i) => <path key={i} d={strokePath(s)} />)}
    </svg>
  );
}

/** 画面右上角的「构图线」按钮与设置弹层 */
export function LiveCamGuideMenu({ guide, onChange }: { guide: LiveGuideSettings; onChange: (patch: Partial<LiveGuideSettings>) => void }) {
  const t = useT();
  const active = guide.style !== 'none' || guide.aspect !== 'original' || guide.safe;
  const oriented = ORIENTED.includes(guide.style);
  return (
    <Popover>
      <Tip tip={t('livecam.guide.tip')} placement="bottom">
        <Button size="sm" variant="ghost" className={`livecam-tb-btn vrcpa-toggle-btn ${active ? 'is-active' : ''}`} aria-label={t('livecam.guide.title')}>
          <Grid3x3 size={14} />
          <span>{t('livecam.guide.title')}</span>
          <ChevronDown size={12} />
        </Button>
      </Tip>
      <Popover.Content placement="bottom end" className="livecam-guide-pop">
        <Popover.Dialog aria-label={t('livecam.guide.title')}>
          <div className="livecam-guide-head">
            <strong>{t('livecam.guide.title')}</strong>
            <IconButton
              icon={<RotateCw size={13} />}
              label={t('livecam.guide.rotate')}
              isDisabled={!oriented}
              onPress={() => onChange({ orientation: ((guide.orientation + 1) % 4) as LiveGuideSettings['orientation'] })}
            />
            <IconButton
              icon={<FlipHorizontal2 size={13} />}
              label={t('livecam.guide.flip')}
              isDisabled={!oriented}
              isActive={guide.flip}
              onPress={() => onChange({ flip: !guide.flip })}
            />
          </div>
          <div className="livecam-guide-grid" role="radiogroup" aria-label={t('livecam.guide.style')}>
            {LIVE_GUIDE_STYLES.map((style) => (
              <button
                key={style}
                type="button"
                role="radio"
                aria-checked={guide.style === style}
                className="livecam-guide-opt"
                onClick={() => onChange({ style })}
              >
                <span className="livecam-guide-thumb"><Thumb style={style} orientation={guide.orientation} flip={guide.flip} /></span>
                <span>{t(`livecam.guide.style.${style}` as DictKey)}</span>
              </button>
            ))}
          </div>
          <div className="livecam-guide-row">
            <span>{t('livecam.guide.aspect')}</span>
            <Segmented
              ariaLabel={t('livecam.guide.aspect')}
              value={guide.aspect}
              fullWidth={false}
              className="livecam-guide-chips"
              onChange={(aspect) => onChange({ aspect })}
              options={LIVE_GUIDE_ASPECTS.map((id) => ({ id, label: id === 'original' ? t('livecam.guide.original') : id }))}
            />
          </div>
          <div className="livecam-guide-row">
            <Tip tip={t('livecam.guide.cropOnEditTip')} placement="left"><span>{t('livecam.guide.cropOnEdit')}</span></Tip>
            <Toggle
              ariaLabel={t('livecam.guide.cropOnEdit')}
              isSelected={guide.cropOnEdit && guide.aspect !== 'original'}
              isDisabled={guide.aspect === 'original'}
              onChange={(cropOnEdit) => onChange({ cropOnEdit })}
            />
          </div>
          <div className="livecam-guide-row">
            <span>{t('livecam.guide.safe')}</span>
            <Toggle ariaLabel={t('livecam.guide.safe')} isSelected={guide.safe} onChange={(safe) => onChange({ safe })} />
          </div>
          <div className="livecam-guide-row">
            <span>{t('livecam.guide.color')}</span>
            <Segmented<LiveGuideColor>
              ariaLabel={t('livecam.guide.color')}
              value={guide.color}
              fullWidth={false}
              onChange={(color) => onChange({ color })}
              options={(['auto', 'white', 'black'] as const).map((id) => ({ id, label: t(`livecam.guide.color.${id}` as DictKey) }))}
            />
          </div>
          <ProSlider
            label={t('livecam.guide.opacity')}
            value={guide.opacity}
            min={10}
            max={100}
            step={5}
            defaultValue={60}
            unit="%"
            onChange={(opacity) => onChange({ opacity })}
          />
          <p className="livecam-guide-foot">{t('livecam.guide.keys')}</p>
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}
