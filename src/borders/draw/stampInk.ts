/**
 * 印章程序化描边与印泥缺墨质感工具（供 src/borders/stamp.ts 使用）。
 */
import { seededRandom } from './shapes';

export function drawMiniStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.44;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + rad * Math.cos(ang);
    const y = cy + rad * Math.sin(ang);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 沿椭圆/圆形路径分段描边，给外圈加 ±8% 确定性线宽抖动模拟真实印章边缘 */
export function strokeJitteredEllipse(
  ctx: CanvasRenderingContext2D, rx: number, ry: number, baseW: number, color: string, rand: () => number,
): void {
  const segs = 72;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const jitter = 1 + (rand() * 2 - 1) * 0.08;
    ctx.lineWidth = baseW * jitter;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, a0, a1 + 0.015);
    ctx.stroke();
  }
  ctx.restore();
}

function hexVertices(r: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3; // 平顶六边形：顶边与底边水平
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

export function strokeJitteredHex(
  ctx: CanvasRenderingContext2D, r: number, baseW: number, color: string, rand: () => number,
): void {
  const pts = hexVertices(r);
  const subs = 10;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let side = 0; side < 6; side++) {
    const [x0, y0] = pts[side];
    const [x1, y1] = pts[(side + 1) % 6];
    for (let s = 0; s < subs; s++) {
      const t0 = s / subs;
      const t1 = (s + 1) / subs;
      ctx.lineWidth = baseW * (1 + (rand() * 2 - 1) * 0.08);
      ctx.beginPath();
      ctx.moveTo(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0);
      ctx.lineTo(x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function strokeHex(ctx: CanvasRenderingContext2D, r: number, lw: number, color: string): void {
  const pts = hexVertices(r);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
}

/** 确定性低频缺墨镂空（destination-out，覆盖率约 10–12%，斑块尺寸随 D 缩放） */
export function applyInkDistress(
  ctx: CanvasRenderingContext2D, rx: number, ry: number, D: number, seed: number,
): void {
  const rand = seededRandom(seed ^ 0x9e3779b9);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  // 细密微斑（0.005D–0.015D），覆盖率 ~11%，模拟印泥颗粒同时不遮断单个数字
  const area = Math.PI * rx * ry;
  const targetArea = area * 0.11;
  let covered = 0;
  let guard = 0;
  while (covered < targetArea && guard++ < 520) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand());
    const x = Math.cos(ang) * rx * rad;
    const y = Math.sin(ang) * ry * rad;
    const brx = (0.005 + rand() * 0.011) * D;
    const bry = brx * (0.55 + rand() * 0.85);
    const rot = rand() * Math.PI;
    const alpha = 0.30 + rand() * 0.35;
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, brx, bry, rot, 0, Math.PI * 2);
    ctx.fill();
    covered += Math.PI * brx * bry * alpha;
  }
  ctx.restore();
}
