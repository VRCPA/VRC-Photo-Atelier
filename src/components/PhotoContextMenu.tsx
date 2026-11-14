import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus, Settings2, Star, Tag, X, XCircle } from 'lucide-react';
import { ColorLabel, PhotoItem, TagDef } from '../types/editor';
import { COLOR_LABELS } from './Filmstrip';
import { useT } from '../i18n';

export interface CtxMenuTarget {
  id: string;
  x: number;
  y: number;
}

interface PhotoContextMenuProps {
  target: CtxMenuTarget | null;
  photo: PhotoItem | null;
  tags: TagDef[];
  onClose: () => void;
  onUpdateMeta: (id: string, patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel'>>) => void;
  onToggleTag: (id: string, tagId: string) => void;
  onCreateTag: (name: string) => string | null;
  onOpenSettings: () => void;
}

/** 图片右键菜单：旗标、星级、颜色标签、自定义标签（图库与胶片栏共用） */
export const PhotoContextMenu: React.FC<PhotoContextMenuProps> = ({
  target,
  photo,
  tags,
  onClose,
  onUpdateMeta,
  onToggleTag,
  onCreateTag,
  onOpenSettings,
}) => {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [newTag, setNewTag] = useState('');

  // 先按点击位置摆好，再按实际尺寸收回窗口内；换了照片或标签数量变化时重新测量
  useLayoutEffect(() => {
    if (!target || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const pad = 8;
    setPos({
      x: Math.max(pad, Math.min(target.x, window.innerWidth - r.width - pad)),
      y: Math.max(pad, Math.min(target.y, window.innerHeight - r.height - pad)),
    });
  }, [target, photo?.id, tags.length]);

  // 每次打开都是新的输入
  useEffect(() => {
    setNewTag('');
  }, [target?.id, target?.x, target?.y]);

  useEffect(() => {
    if (!target) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [target, onClose]);

  if (!target || !photo) return null;
  const photoTags = photo.tags ?? [];
  const apply = (patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel'>>) => onUpdateMeta(photo.id, patch);

  const submitTag = () => {
    const name = newTag.trim();
    if (!name) return;
    const id = onCreateTag(name);
    if (id) onToggleTag(photo.id, id);
    setNewTag('');
  };

  return createPortal(
    <div
      ref={ref}
      className="ctx-menu"
      role="menu"
      aria-label={t('ctx.title')}
      style={{ left: pos?.x ?? target.x, top: pos?.y ?? target.y, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="ctx-section">
        <span className="ctx-label">{t('ctx.flag')}</span>
        <div className="ctx-row">
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={photo.flag === 'picked'}
            className={`ctx-item ${photo.flag === 'picked' ? 'is-active' : ''}`}
            onClick={() => apply({ flag: photo.flag === 'picked' ? 'none' : 'picked' })}
          >
            <Check size={13} /> {t('strip.picked')}
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={photo.flag === 'rejected'}
            className={`ctx-item ${photo.flag === 'rejected' ? 'is-active' : ''}`}
            onClick={() => apply({ flag: photo.flag === 'rejected' ? 'none' : 'rejected' })}
          >
            <XCircle size={13} /> {t('strip.rejected')}
          </button>
        </div>
      </div>

      <div className="ctx-section">
        <span className="ctx-label">{t('ctx.rating')}</span>
        <div className="ctx-row">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className={`ctx-star ${photo.rating >= n ? 'is-lit' : ''}`}
              aria-label={`${n} ★`}
              aria-pressed={photo.rating >= n}
              onClick={() => apply({ rating: photo.rating === n ? 0 : n })}
            >
              <Star size={14} fill={photo.rating >= n ? 'currentColor' : 'none'} />
            </button>
          ))}
          <button type="button" className="ctx-clear" aria-label={t('ctx.clear')} onClick={() => apply({ rating: 0 })}>
            <X size={12} />
          </button>
        </div>
      </div>

      <div className="ctx-section">
        <span className="ctx-label">{t('ctx.labels')}</span>
        <div className="ctx-row">
          {COLOR_LABELS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={`ctx-dot ${photo.colorLabel === c.key ? 'is-active' : ''}`}
              style={{ backgroundColor: c.hex }}
              title={t(c.label)}
              aria-label={t(c.label)}
              aria-pressed={photo.colorLabel === c.key}
              onClick={() => apply({ colorLabel: (photo.colorLabel === c.key ? 'none' : c.key) as ColorLabel })}
            />
          ))}
          <button type="button" className="ctx-clear" aria-label={t('ctx.clear')} onClick={() => apply({ colorLabel: 'none' })}>
            <Minus size={12} />
          </button>
        </div>
      </div>

      <div className="ctx-sep" />

      <div className="ctx-section">
        <span className="ctx-label">
          <Tag size={11} /> {t('ctx.tags')}
        </span>
        <div className="ctx-tags">
          {tags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              className={`ctx-tag ${photoTags.includes(tag.id) ? 'is-active' : ''}`}
              aria-pressed={photoTags.includes(tag.id)}
              onClick={() => onToggleTag(photo.id, tag.id)}
            >
              <span className="ctx-tag-dot" style={{ backgroundColor: `color-mix(in srgb, ${tag.color} 70%, transparent)` }} />
              {tag.name}
              {photoTags.includes(tag.id) && <Check size={11} />}
            </button>
          ))}
          {!tags.length && <span className="ctx-hint">{t('ctx.noTags')}</span>}
        </div>
        <div className="ctx-newtag">
          <input
            className="ctx-input"
            value={newTag}
            maxLength={24}
            placeholder={t('ctx.newTagPlaceholder')}
            onChange={(e) => setNewTag(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') submitTag();
            }}
          />
          <button type="button" className="ctx-add" disabled={!newTag.trim()} onClick={submitTag} aria-label={t('ctx.newTag')}>
            <Plus size={13} />
          </button>
        </div>
      </div>

      <div className="ctx-sep" />
      <button
        type="button"
        role="menuitem"
        className="ctx-item ctx-manage"
        onClick={() => {
          onOpenSettings();
          onClose();
        }}
      >
        <Settings2 size={13} /> {t('ctx.manageTags')}
      </button>
    </div>,
    document.body
  );
};
