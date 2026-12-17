import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Frame, Minus, Plus, ScanEye, Settings2, Star, Tag, Trash2, X, XCircle } from 'lucide-react';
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
  onOpenAiVisibility?: (id: string) => void;
  onMakeBorder?: (photoId: string) => void;
  /** 删除照片（移到回收站）；返回是否成功；Web 模式下省略 */
  onDelete?: (id: string) => Promise<boolean> | boolean;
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
  onOpenAiVisibility,
  onMakeBorder,
  onDelete,
}) => {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [newTag, setNewTag] = useState('');
  /** 二级确认菜单：删除照片 */
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const subRef = useRef<HTMLDivElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const [subPos, setSubPos] = useState<{ left?: number; right?: number; top: number }>({ top: 0 });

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

  // 每次打开都是新的输入，并收起二级菜单
  useEffect(() => {
    setNewTag('');
    setConfirmDelete(false);
    setDeleting(false);
  }, [target?.id, target?.x, target?.y]);

  // 二级菜单贴在主菜单右侧；右边放不下就放左边，并保证不超出窗口
  useLayoutEffect(() => {
    const menu = ref.current;
    const sub = subRef.current;
    if (!confirmDelete || !menu || !sub) return;
    const m = menu.getBoundingClientRect();
    const s = sub.getBoundingClientRect();
    const pad = 8;
    const gap = 6;
    // 与“删除照片”这一行的底边对齐，再收回到窗口内
    const btn = deleteRef.current;
    const wanted = btn ? btn.offsetTop + btn.offsetHeight - s.height : 0;
    const min = pad - m.top;
    const max = window.innerHeight - pad - s.height - m.top;
    const top = Math.max(min, Math.min(wanted, max));
    const canRight = m.right + gap + s.width + pad <= window.innerWidth;
    const canLeft = m.left - gap - s.width >= pad;
    if (canRight) setSubPos({ left: m.width + gap, top });
    else if (canLeft) setSubPos({ right: m.width + gap, top });
    else setSubPos({ left: Math.max(pad - m.left, window.innerWidth - pad - s.width - m.left), top });
  }, [confirmDelete]);

  useEffect(() => {
    if (!target) return;
    lastFocusedRef.current = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      ref.current?.querySelector<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], button')?.focus();
    });
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        // 先关上二级确认
        if (confirmDelete) setConfirmDelete(false);
        else onClose();
        return;
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && ref.current?.contains(document.activeElement)) {
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)'));
        if (!items.length) return;
        e.preventDefault();
        const cur = items.indexOf(document.activeElement as HTMLElement);
        const next = cur < 0 ? 0 : (cur + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    };
    const closeOnViewportChange = () => onClose();
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('resize', closeOnViewportChange);
    window.addEventListener('scroll', closeOnViewportChange, true);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', closeOnViewportChange);
      window.removeEventListener('scroll', closeOnViewportChange, true);
      const prev = lastFocusedRef.current;
      if (prev && prev.isConnected && document.activeElement === document.body) prev.focus();
    };
  }, [target, onClose, confirmDelete]);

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
      {onOpenAiVisibility && (
        <button
          type="button"
          role="menuitem"
          className="ctx-item"
          onClick={() => {
            onOpenAiVisibility(photo.id);
            onClose();
          }}
        >
          <ScanEye size={13} /> {t('aiv.menu')}
        </button>
      )}

      {onMakeBorder && (
        <>
          <div className="ctx-sep" />
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => {
              onMakeBorder(photo.id);
              onClose();
            }}
          >
            <Frame size={14} /> {t('ctx.makeBorder')}
          </button>
        </>
      )}

      {onDelete && photo.relPath && (
      <>
      <div className="ctx-sep" />
      <button
        type="button"
        ref={deleteRef}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={confirmDelete}
        className={`ctx-item ctx-delete ${confirmDelete ? 'is-open' : ''}`}
        onClick={() => setConfirmDelete((v) => !v)}
      >
        <Trash2 size={13} /> {t('ctx.delete')}
        <ChevronRight size={12} className="ctx-arrow" />
      </button>

      {confirmDelete && (
        <div
          ref={subRef}
          className="ctx-sub"
          role="menu"
          aria-label={t('ctx.deleteTitle')}
          style={{ left: subPos.left, right: subPos.right, top: subPos.top }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="ctx-sub-head">
            <Trash2 size={13} /> {t('ctx.deleteTitle')}
          </div>
          <div className="ctx-sub-photo">
            <img src={photo.thumbUrl ?? photo.url} alt="" />
            <span title={photo.relPath ?? photo.name}>{photo.relPath ?? photo.name}</span>
          </div>
          <p className="ctx-sub-desc">{t('ctx.deleteDesc')}</p>
          <div className="ctx-sub-actions">
            <button type="button" role="menuitem" className="ctx-btn" onClick={() => setConfirmDelete(false)}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              role="menuitem"
              className="ctx-btn is-danger"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  const ok = await onDelete(photo.id);
                  if (ok) onClose();
                  else setConfirmDelete(false);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              <Trash2 size={12} /> {t('ctx.deleteConfirm')}
            </button>
          </div>
        </div>
      )}
      </>
      )}
    </div>,
    document.body
  );
};
