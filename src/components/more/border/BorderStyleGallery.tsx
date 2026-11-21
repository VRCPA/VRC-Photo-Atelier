import { useEffect, useRef, type KeyboardEvent } from 'react';
import { BORDER_CATEGORIES, listBorderStyles } from '../../../borders/registry';
import type { BorderStyleId } from '../../../borders/types';
import { useT } from '../../../i18n';

export interface BorderStyleGalleryProps {
  value: BorderStyleId;
  onChange: (id: BorderStyleId) => void;
  /** 样式缩略图（73 用当前照片按 240px 长边渲染后给 objectURL）；缺失时显示占位 */
  thumbs: Partial<Record<BorderStyleId, string>>;
  disabled?: boolean;
}

export function BorderStyleGallery({ value, onChange, thumbs, disabled }: BorderStyleGalleryProps) {
  const t = useT();
  const tileRefs = useRef(new Map<BorderStyleId, HTMLButtonElement>());
  const styles = listBorderStyles();
  const ordered = BORDER_CATEGORIES.flatMap(cat => styles.filter(s => s.category === cat.id));
  const focusTarget = ordered.some(s => s.id === value) ? value : ordered[0]?.id;

  useEffect(() => {
    tileRefs.current.get(value)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [value]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !ordered.length) return;
    let delta = 0;
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') delta = -1;
    else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') delta = 1;
    else return;
    e.preventDefault();
    const activeIndex = ordered.findIndex(s => s.id === value);
    const base = activeIndex >= 0 ? activeIndex : 0;
    const next = ordered[(base + delta + ordered.length) % ordered.length];
    if (!next) return;
    tileRefs.current.get(next.id)?.focus();
    onChange(next.id);
  };

  return (
    <div className="border-gallery" role="radiogroup" aria-label={t('border.section.style')} onKeyDown={onKeyDown}>
      {BORDER_CATEGORIES.map(cat => {
        const items = styles.filter(s => s.category === cat.id);
        if (!items.length) return null;
        return (
          <section className="border-gallery-group" key={cat.id}>
            <h3 className="border-gallery-heading">{t(cat.labelKey)}</h3>
            <div className="border-gallery-list">
              {items.map(s => (
                <button
                  key={s.id}
                  ref={el => {
                    if (el) tileRefs.current.set(s.id, el);
                    else tileRefs.current.delete(s.id);
                  }}
                  type="button"
                  role="radio"
                  aria-checked={value === s.id}
                  tabIndex={focusTarget === s.id ? 0 : -1}
                  className="border-style-tile"
                  data-selected={value === s.id || undefined}
                  disabled={disabled}
                  onClick={() => onChange(s.id)}
                  title={t(s.descKey)}
                >
                  <span className="border-style-thumb">
                    {thumbs[s.id] ? (
                      <img src={thumbs[s.id]} alt="" draggable={false} />
                    ) : (
                      <span className="border-style-thumb-empty" aria-hidden />
                    )}
                  </span>
                  <span className="border-style-name">{t(s.labelKey)}</span>
                  <span className="border-style-desc">{t(s.descKey)}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
