import type { Dispatch, FC, SetStateAction } from 'react';
import { Button } from '@heroui/react';
import { ChevronUp, Columns, Eye, Redo2, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { guideAnchor } from '../guide/anchors';
import { useT } from '../i18n';
import type { PhotoItem } from '../types/editor';
import { IconButton, Tip, TipTrigger } from './ui';

export interface CanvasToolbarProps {
  currentPhoto: PhotoItem;
  handleUndo: () => void;
  handleRedo: () => void;
  splitCompare: boolean;
  setSplitCompare: Dispatch<SetStateAction<boolean>>;
  bypassPreview: boolean;
  setBypassPreview: Dispatch<SetStateAction<boolean>>;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  setPan: Dispatch<SetStateAction<{ x: number; y: number }>>;
  cssW: number;
  dpr: number;
  outDims: { w: number; h: number };
  maxZoom: number;
  collapsed: boolean;
  onToggle: () => void;
}

/** 画布左上角的可折叠竖向工具条（历史 / 对比 / 缩放） */
export const CanvasToolbar: FC<CanvasToolbarProps> = ({
  currentPhoto,
  handleUndo,
  handleRedo,
  splitCompare,
  setSplitCompare,
  bypassPreview,
  setBypassPreview,
  zoom,
  setZoom,
  setPan,
  cssW,
  dpr,
  outDims,
  maxZoom,
  collapsed,
  onToggle,
}) => {
  const t = useT();
  const toggleLabel = collapsed ? t('canvas.toolsExpand') : t('canvas.toolsCollapse');

  return (
    <div
      className={`canvas-toolbar ${collapsed ? 'is-collapsed' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <Tip tip={toggleLabel} placement="right">
        <TipTrigger
          as="button"
          type="button"
          className="canvas-toolbar-toggle"
          aria-expanded={!collapsed}
          aria-label={toggleLabel}
          onClick={onToggle}
        >
          <ChevronUp size={15} className="canvas-toolbar-chevron" />
        </TipTrigger>
      </Tip>

      {!collapsed && (
        <div className="canvas-toolbar-body">
          <div className="canvas-toolbar-group" {...guideAnchor('top-history')}>
            <IconButton
              icon={<Undo2 size={15} />}
              label={t('top.undo')}
              placement="right"
              isDisabled={currentPhoto.historyIndex <= 0}
              onPress={handleUndo}
            />
            <IconButton
              icon={<Redo2 size={15} />}
              label={t('top.redo')}
              placement="right"
              isDisabled={currentPhoto.historyIndex >= currentPhoto.history.length - 1}
              onPress={handleRedo}
            />
          </div>

          <span className="canvas-toolbar-sep" />

          <div className="canvas-toolbar-group">
            <Tip tip={t('top.compareTip')} placement="right">
              <Button
                {...guideAnchor('top-compare')}
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={t('top.compare')}
                aria-pressed={splitCompare}
                className={`vrcpa-icon-btn vrcpa-toggle-btn ${splitCompare ? 'is-active' : ''}`}
                onPress={() => setSplitCompare((v) => !v)}
              >
                <Columns size={15} />
              </Button>
            </Tip>
            <button
              {...guideAnchor('top-original')}
              type="button"
              aria-label={t('top.original')}
              aria-pressed={bypassPreview}
              className={`button button--sm button--ghost button--icon-only vrcpa-icon-btn vrcpa-toggle-btn ${bypassPreview ? 'is-active' : ''}`}
              onPointerDown={() => setBypassPreview(true)}
              onPointerUp={() => setBypassPreview(false)}
              onPointerLeave={() => setBypassPreview(false)}
              onPointerCancel={() => setBypassPreview(false)}
              onLostPointerCapture={() => setBypassPreview(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setBypassPreview(true);
                }
              }}
              onKeyUp={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setBypassPreview(false);
                }
              }}
              onBlur={() => setBypassPreview(false)}
              title={t('top.originalTip')}
            >
              <Eye size={15} />
            </button>
          </div>

          <span className="canvas-toolbar-sep" />

          <div className="canvas-toolbar-group" {...guideAnchor('top-zoom')}>
            <IconButton
              icon={<ZoomIn size={15} />}
              label={t('top.zoomIn')}
              placement="right"
              isDisabled={zoom >= maxZoom - 1e-4}
              onPress={() => setZoom((z) => Math.min(maxZoom, Number((z * 1.25).toFixed(3))))}
            />
            <Tip tip={t('top.zoomFit')} placement="right">
              <Button
                size="sm"
                variant="ghost"
                className="canvas-zoom-readout"
                onPress={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {Math.round((cssW * dpr * zoom * 100) / Math.max(1, outDims.w))}%
              </Button>
            </Tip>
            <IconButton
              icon={<ZoomOut size={15} />}
              label={t('top.zoomOut')}
              placement="right"
              isDisabled={zoom <= 0.5 + 1e-4}
              onPress={() => {
                const next = Math.max(0.5, Number((zoom / 1.25).toFixed(2)));
                setZoom(next);
                if (next <= 1) setPan({ x: 0, y: 0 });
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
