import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { aspectRect, guideStrokes, safeFrameStrokes, strokePath, type Rect } from '../../livecam/guides';
import { drawPeaking } from '../../livecam/peaking';
import { usePoseRoll } from '../../livecam/pose';
import { ROLL_RANGE_DEG } from '../../livecam/poseMath';
import type { LiveGuideSettings } from '../../settings/settings';

/** 画布在容器中的显示位置（画布按画面比例居中，尺寸由实时引擎写入 style） */
export function useCanvasBox(canvasRef: RefObject<HTMLCanvasElement | null>, wrapRef: RefObject<HTMLElement | null>, key: unknown): Rect | null {
  const [box, setBox] = useState<Rect | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const update = () => {
      const c = canvas.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      const next = c.width > 0 && c.height > 0 ? { x: c.left - w.left, y: c.top - w.top, w: c.width, h: c.height } : null;
      setBox((prev) => (prev && next && Math.abs(prev.x - next.x) < 0.5 && Math.abs(prev.y - next.y) < 0.5 &&
        Math.abs(prev.w - next.w) < 0.5 && Math.abs(prev.h - next.h) < 0.5 ? prev : next));
    };
    const ro = new ResizeObserver(update);
    ro.observe(canvas);
    ro.observe(wrap);
    update();
    return () => ro.disconnect();
  }, [canvasRef, wrapRef, key]);
  return box;
}

const PEAK_COLOR: [number, number, number] = [255, 64, 64];
const PEAK_INTERVAL_MS = 160;

/** 构图线、画幅遮罩、安全框、水平仪、峰值与对焦框（只画在预览上，不进照片） */
export function LiveCamGuides({ box, guide, canvasRef, levelEnabled, af }: {
  box: Rect;
  guide: LiveGuideSettings;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  levelEnabled: boolean;
  af: { x: number; y: number; key: number } | null;
}) {
  const area = useMemo(() => aspectRect(box.w, box.h, guide.aspect), [box.w, box.h, guide.aspect]);
  const paths = useMemo(() => {
    const strokes = [
      ...guideStrokes(guide.style, area.w, area.h, guide.orientation, guide.flip),
      ...(guide.safe ? safeFrameStrokes(area.w, area.h) : []),
    ];
    return strokes.map((s) => ({ d: strokePath(s, area.x, area.y), dashed: s.dashed }));
  }, [area, guide.style, guide.orientation, guide.flip, guide.safe]);
  const masked = guide.aspect !== 'original';
  const opacity = guide.opacity / 100;
  return (
    <div className="livecam-guides" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} data-color={guide.color}>
      {guide.peaking && <PeakingLayer canvasRef={canvasRef} />}
      <svg className="livecam-guides-svg" width={box.w} height={box.h} viewBox={`0 0 ${box.w} ${box.h}`} aria-hidden>
        {masked && (
          <path
            className="livecam-guides-mask"
            fillRule="evenodd"
            d={`M0 0H${box.w}V${box.h}H0Z M${area.x} ${area.y}h${area.w}v${area.h}h${-area.w}Z`}
          />
        )}
        <g style={{ opacity }}>
          {guide.color === 'auto' && paths.map((p, i) => <path key={`u${i}`} d={p.d} className="livecam-guide-under" />)}
          {paths.map((p, i) => <path key={i} d={p.d} className="livecam-guide-line" strokeDasharray={p.dashed ? '6 5' : undefined} />)}
          {masked && <rect x={area.x} y={area.y} width={area.w} height={area.h} className="livecam-guide-line" />}
        </g>
      </svg>
      {levelEnabled && <LevelGauge />}
      {af && <span key={af.key} className="livecam-af" style={{ left: `${af.x * 100}%`, top: `${af.y * 100}%` }} aria-hidden />}
    </div>
  );
}

/** 水平仪：用 VRCPA 的横滚值（画面中的地平线与相机横滚方向相反） */
function LevelGauge() {
  const roll = usePoseRoll() * ROLL_RANGE_DEG;
  const level = Math.abs(roll) < 0.5;
  const shown = Math.round(roll * 10) / 10;
  return (
    <div className="livecam-level" data-level={level || undefined} aria-hidden>
      <span className="livecam-level-ref" />
      <span className="livecam-level-line" style={{ transform: `rotate(${-roll}deg)` }} />
      <span className="livecam-level-dot" />
      <b className="livecam-level-val">{`${shown.toFixed(1)}°`.replace('-', '−')}</b>
    </div>
  );
}

function PeakingLayer({ canvasRef }: { canvasRef: RefObject<HTMLCanvasElement | null> }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => {
      const source = canvasRef.current;
      const target = ref.current;
      if (source && target) drawPeaking(source, target, 480, PEAK_COLOR);
    }, PEAK_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [canvasRef]);
  return <canvas ref={ref} className="livecam-peaking" aria-hidden />;
}
