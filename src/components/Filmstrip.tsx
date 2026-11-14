import React from 'react';
import {
  Check,
  Copy,
  ClipboardPaste,
  Flag,
  FolderPlus,
  RefreshCw,
  Star,
  XCircle,
} from 'lucide-react';
import { ColorLabel, FlagStatus, PhotoItem } from '../types/editor';
import { isPhotoDirty } from '../workspace/workspace';

interface FilmstripProps {
  photos: PhotoItem[];
  currentPhotoId: string;
  onSelectPhoto: (id: string) => void;
  onUpdatePhotoMeta: (
    id: string,
    patch: Partial<Pick<PhotoItem, 'rating' | 'flag' | 'colorLabel'>>
  ) => void;
  minRatingFilter: number;
  onChangeRatingFilter: (r: number) => void;
  flagFilter: 'all' | 'picked' | 'rejected';
  onChangeFlagFilter: (f: 'all' | 'picked' | 'rejected') => void;
  colorFilter: ColorLabel | 'all';
  onChangeColorFilter: (c: ColorLabel | 'all') => void;
  onCopySettings: () => void;
  onPasteSettings: () => void;
  hasCopiedSettings: boolean;
  onSyncToAllFiltered: () => void;
  onImportClick: () => void;
}

const COLOR_LABELS: Array<{ key: ColorLabel; hex: string; title: string }> = [
  { key: 'red', hex: '#ef4444', title: '红色标签 (快捷键 6)' },
  { key: 'yellow', hex: '#eab308', title: '黄色标签 (快捷键 7)' },
  { key: 'green', hex: '#22c55e', title: '绿色标签 (快捷键 8)' },
  { key: 'blue', hex: '#3b82f6', title: '蓝色标签 (快捷键 9)' },
  { key: 'purple', hex: '#a855f7', title: '紫色标签' },
];

export const Filmstrip: React.FC<FilmstripProps> = ({
  photos,
  currentPhotoId,
  onSelectPhoto,
  onUpdatePhotoMeta,
  minRatingFilter,
  onChangeRatingFilter,
  flagFilter,
  onChangeFlagFilter,
  colorFilter,
  onChangeColorFilter,
  onCopySettings,
  onPasteSettings,
  hasCopiedSettings,
  onSyncToAllFiltered,
  onImportClick,
}) => {
  const filteredPhotos = photos.filter((p) => {
    if (p.rating < minRatingFilter) return false;
    if (flagFilter !== 'all' && p.flag !== flagFilter) return false;
    if (colorFilter !== 'all' && p.colorLabel !== colorFilter) return false;
    return true;
  });

  return (
    <footer className="filmstrip-container">
      <div className="filmstrip-toolbar">
        <div className="filmstrip-left-tools">
          <button
            type="button"
            className="strip-action-btn primary-tint"
            onClick={onImportClick}
            title="导入本地照片 (支持 JPG/PNG/WebP/RAW 预览)"
          >
            <FolderPlus size={14} />
            <span>导入照片</span>
          </button>

          <span className="strip-divider" />

          <button
            type="button"
            className="strip-action-btn"
            onClick={onCopySettings}
            title="复制当前照片的所有调色与人像精修参数 (Ctrl+C)"
          >
            <Copy size={13} />
            <span>复制参数</span>
          </button>

          <button
            type="button"
            className="strip-action-btn"
            disabled={!hasCopiedSettings}
            onClick={onPasteSettings}
            title="粘贴调色参数到当前照片 (Ctrl+V)"
          >
            <ClipboardPaste size={13} />
            <span>粘贴参数</span>
          </button>

          <button
            type="button"
            className="strip-action-btn sync-highlight"
            onClick={onSyncToAllFiltered}
            title="将当前照片的调整参数批量同步到筛选出的所有照片"
          >
            <RefreshCw size={13} />
            <span>一键同步至筛选图库 ({filteredPhotos.length}张)</span>
          </button>
        </div>

        <div className="filmstrip-filters">
          <span className="filter-label">筛选器:</span>
          {/* Flag Filter */}
          <div className="filter-pill-group">
            <button
              type="button"
              className={`mini-filter-btn ${flagFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => onChangeFlagFilter('all')}
            >
              全部
            </button>
            <button
              type="button"
              className={`mini-filter-btn ${flagFilter === 'picked' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeFlagFilter(flagFilter === 'picked' ? 'all' : 'picked')
              }
              title="仅显示留用旗标 (快捷键 P)"
            >
              <Flag size={12} /> 留用
            </button>
            <button
              type="button"
              className={`mini-filter-btn ${flagFilter === 'rejected' ? 'is-active' : ''}`}
              onClick={() =>
                onChangeFlagFilter(flagFilter === 'rejected' ? 'all' : 'rejected')
              }
              title="仅显示排除旗标 (快捷键 X)"
            >
              <XCircle size={12} /> 排除
            </button>
          </div>

          {/* Star Filter */}
          <div className="star-filter-group" title="按最低星级筛选 (快捷键 1-5 设置星级)">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                className={`star-btn ${minRatingFilter >= star ? 'is-lit' : ''}`}
                onClick={() =>
                  onChangeRatingFilter(minRatingFilter === star ? 0 : star)
                }
              >
                <Star size={13} fill={minRatingFilter >= star ? '#f59e0b' : 'none'} />
              </button>
            ))}
          </div>

          {/* Color Label Filter */}
          <div className="color-dots-filter">
            {COLOR_LABELS.map((c) => (
              <button
                key={c.key}
                type="button"
                className={`color-dot-btn ${colorFilter === c.key ? 'is-active' : ''}`}
                style={{ backgroundColor: c.hex }}
                title={`筛选${c.title}`}
                onClick={() =>
                  onChangeColorFilter(colorFilter === c.key ? 'all' : c.key)
                }
              />
            ))}
          </div>
        </div>
      </div>

      <div className="filmstrip-scroll">
        {filteredPhotos.map((photo, idx) => {
          const isCurrent = photo.id === currentPhotoId;
          const isEdited = photo.historyIndex > 0;
          const labelMeta = COLOR_LABELS.find((c) => c.key === photo.colorLabel);

          return (
            <div
              key={photo.id}
              className={`film-card ${isCurrent ? 'is-current' : ''} ${
                photo.flag === 'rejected' ? 'is-rejected' : ''
              }`}
              onClick={() => onSelectPhoto(photo.id)}
            >
              <div className="film-card-top">
                <span className="film-index">#{idx + 1}</span>
                {labelMeta && (
                  <span
                    className="film-color-tag"
                    style={{ backgroundColor: labelMeta.hex }}
                  />
                )}
                {isPhotoDirty(photo) ? (
                  <span className="film-edited-badge film-unsaved-badge" title="有未保存的修改 (Ctrl+S)">
                    ●
                  </span>
                ) : (
                  isEdited && (
                    <span className="film-edited-badge" title="包含修改">
                      ±
                    </span>
                  )
                )}
              </div>

              <div className="film-thumb-box">
                <img src={photo.thumbUrl ?? photo.url} alt={photo.name} className="film-thumb-img" loading="lazy" decoding="async" />
              </div>

              <div className="film-card-bottom" onClick={(e) => e.stopPropagation()}>
                <div className="film-stars">
                  {[1, 2, 3, 4, 5].map((st) => (
                    <button
                      key={st}
                      type="button"
                      className="thumb-star"
                      onClick={() =>
                        onUpdatePhotoMeta(photo.id, {
                          rating: photo.rating === st ? 0 : st,
                        })
                      }
                    >
                      <Star
                        size={10}
                        fill={photo.rating >= st ? '#fbbf24' : 'none'}
                        color={photo.rating >= st ? '#fbbf24' : '#64748b'}
                      />
                    </button>
                  ))}
                </div>

                <div className="film-flags">
                  <button
                    type="button"
                    className={`thumb-flag-btn ${
                      photo.flag === 'picked' ? 'is-picked' : ''
                    }`}
                    title="标记为留用 (P)"
                    onClick={() =>
                      onUpdatePhotoMeta(photo.id, {
                        flag: photo.flag === 'picked' ? 'none' : 'picked',
                      })
                    }
                  >
                    <Check size={11} />
                  </button>
                </div>
              </div>
              <div className="film-filename" title={photo.name}>
                {photo.name}
              </div>
            </div>
          );
        })}
      </div>
    </footer>
  );
};
