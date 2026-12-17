import React, { useEffect, useRef } from 'react';
import { PhotoItem } from '../types/editor';
import { useT } from '../i18n';
import { guideAnchor } from '../guide/anchors';

interface HistogramProps {
  data: {
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
    lum: Uint32Array;
    highlightClipped: boolean;
    shadowClipped: boolean;
  };
  showClipping: boolean;
  onToggleClipping: () => void;
  photo?: PhotoItem;
  cursorRgb: { r: number; g: number; b: number } | null;
}

export const Histogram: React.FC<HistogramProps> = ({
  data,
  showClipping,
  onToggleClipping,
  photo,
  cursorRgb,
}) => {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Zone grid lines (Blacks, Shadows, Exposure, Highlights, Whites)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const gx = (w / 4) * i;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }

    // Find max value (excluding extreme 0 and 255 spikes so the curve stays well-proportioned)
    let maxCount = 1;
    for (let i = 2; i < 254; i++) {
      maxCount = Math.max(maxCount, data.r[i], data.g[i], data.b[i], data.lum[i]);
    }

    const drawChannel = (bins: Uint32Array, fillStyle: string, strokeStyle: string) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * w;
        // Smooth 3-tap average
        const prev = bins[Math.max(0, i - 1)];
        const curr = bins[i];
        const next = bins[Math.min(255, i + 1)];
        const val = (prev + curr * 2 + next) / 4;
        const norm = Math.min(1, Math.pow(val / maxCount, 0.68));
        const y = h - norm * (h - 6);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fillStyle = fillStyle;
      ctx.fill();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    };

    ctx.globalCompositeOperation = 'screen';
    drawChannel(data.r, 'rgba(255, 72, 72, 0.34)', 'rgba(255, 95, 95, 0.85)');
    drawChannel(data.g, 'rgba(64, 224, 112, 0.32)', 'rgba(82, 240, 128, 0.85)');
    drawChannel(data.b, 'rgba(68, 148, 255, 0.36)', 'rgba(92, 168, 255, 0.85)');
    drawChannel(data.lum, 'rgba(220, 226, 236, 0.20)', 'rgba(240, 244, 250, 0.65)');
    ctx.globalCompositeOperation = 'source-over';
  }, [data]);

  return (
    <div className="histogram-panel" {...guideAnchor('dock-histogram')}>
      <div className="histogram-canvas-box">
        <canvas ref={canvasRef} width={280} height={106} className="histogram-canvas" />
        {/* Shadow Clipping Warning Button (Top-Left) */}
        <button
          type="button"
          className={`clip-indicator clip-left ${showClipping ? 'is-active' : ''} ${
            data.shadowClipped ? 'has-clip' : ''
          }`}
          onClick={onToggleClipping}
          title={t('histo.clipTip')}
          aria-label={t('histo.clipTip')}
          aria-pressed={showClipping}
        >
          ▲
        </button>
        {/* Highlight Clipping Warning Button (Top-Right) */}
        <button
          type="button"
          {...guideAnchor('dock-clipping')}
          className={`clip-indicator clip-right ${showClipping ? 'is-active' : ''} ${
            data.highlightClipped ? 'has-clip' : ''
          }`}
          onClick={onToggleClipping}
          title={t('histo.clipTip')}
          aria-label={t('histo.clipTip')}
          aria-pressed={showClipping}
        >
          ▲
        </button>
        <div className="histogram-zones">
          <span>{t('histo.blacks')}</span>
          <span>{t('histo.shadows')}</span>
          <span>{t('histo.exposure')}</span>
          <span>{t('histo.highlights')}</span>
          <span>{t('histo.whites')}</span>
        </div>
      </div>

      {(cursorRgb || photo) && (
        <div className="exif-bar">
          {cursorRgb ? (
            <div className="rgb-readout">
              <span className="rgb-r">R: {Math.round((cursorRgb.r / 255) * 100)}%</span>
              <span className="rgb-g">G: {Math.round((cursorRgb.g / 255) * 100)}%</span>
              <span className="rgb-b">B: {Math.round((cursorRgb.b / 255) * 100)}%</span>
              <span className="rgb-raw">
                ({cursorRgb.r}, {cursorRgb.g}, {cursorRgb.b})
              </span>
            </div>
          ) : photo && photo.id !== '__none__' ? (
            <div className="exif-items">
              <span>{photo.meta.iso > 0 ? `ISO ${photo.meta.iso}` : '—'}</span>
              <span>{photo.meta.focalLength}</span>
              <span>{photo.meta.aperture}</span>
              <span>{photo.meta.shutter}</span>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
};
