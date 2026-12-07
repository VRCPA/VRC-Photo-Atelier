import { loadImageElement } from '../engine/imageLoader';

export interface PersonalCard {
  template: 'vrc' | 'x';
  name: string;
  handle: string;
  bio: string;
  status: string;
  badge: string;
  about: string;
  note: string;
  link: string;
  details: string;
  stats: string;
  heading: string;
  action: string;
  accent: string;
  banner: string;
  avatar: string;
}
export const DEFAULT_CARD: PersonalCard = {
  template: 'vrc', name: 'Your name', handle: '@your_name',
  bio: 'Nice to meet you!\nSee you in another world.', status: 'Join me',
  badge: 'Virtual explorer', about: 'ABOUT ME', note: 'A little moment, a new memory.',
  link: 'your.site', details: 'VR • Photography • Friends', stats: '128 Following    256 Followers',
  heading: 'My profile', action: 'Say hello', accent: '#77d6eb', banner: '', avatar: '',
};

export interface CardCropTransform {
  w: number;
  h: number;
  cx: number;
  cy: number;
  maxX: number;
  maxY: number;
  mu: number;
  mv: number;
  rotation: number;
  rad: number;
  cos: number;
  sin: number;
}

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function rotationTrig(rotation: number) {
  const deg = ((rotation % 360) + 360) % 360;
  const snapped = Math.round(deg / 90) * 90;
  if (Math.abs(deg - snapped) < 1e-7) {
    const right = snapped % 360;
    if (right === 0) return { deg: 0, rad: 0, cos: 1, sin: 0, rightAngle: true };
    if (right === 90) return { deg: 90, rad: Math.PI / 2, cos: 0, sin: 1, rightAngle: true };
    if (right === 180) return { deg: 180, rad: Math.PI, cos: -1, sin: 0, rightAngle: true };
    return { deg: 270, rad: (Math.PI * 3) / 2, cos: 0, sin: -1, rightAngle: true };
  }
  const rad = (deg * Math.PI) / 180;
  return { deg, rad, cos: Math.cos(rad), sin: Math.sin(rad), rightAngle: false };
}

/**
 * Computes an inscribed crop transform inside the rotated source image so all four crop corners
 * remain inside the image bounds (no blank/transparent corners at any angle).
 */
export function cardCropTransform(
  width: number,
  height: number,
  ratio: number,
  zoom: number,
  x: number,
  y: number,
  rotation = 0,
): CardCropTransform {
  const z = clamp(zoom, 1, 4);
  const { deg, rad, cos, sin, rightAngle } = rotationTrig(rotation);
  const ac = Math.abs(cos), as = Math.abs(sin);
  // Inset non-right-angle bounds by 1 source pixel per edge so rotated canvas AA cannot sample outside.
  const effW = rightAngle || width <= 4 ? width : width - 2;
  const effH = rightAngle || height <= 4 ? height : height - 2;
  const wMax = Math.min(effW / (ac + as / ratio), effH / (as + ac / ratio));
  const w = wMax / z;
  const h = w / ratio;
  const eu = (w * ac + h * as) / 2;
  const ev = (w * as + h * ac) / 2;
  const mu = Math.max(0, effW / 2 - eu);
  const mv = Math.max(0, effH / 2 - ev);
  const maxX = mu * ac + mv * as;
  const maxY = mu * as + mv * ac;
  const dx = (2 * clamp(x, 0, 1) - 1) * maxX;
  const dy = (2 * clamp(y, 0, 1) - 1) * maxY;
  const cu = clamp(dx * cos + dy * sin, -mu, mu);
  const cv = clamp(-dx * sin + dy * cos, -mv, mv);
  const cx = cu * cos - cv * sin;
  const cy = cu * sin + cv * cos;
  return { w, h, cx, cy, maxX, maxY, mu, mv, rotation: deg, rad, cos, sin };
}

/** Maps a view-space pan delta onto normalized [0, 1] slider positions clamped to the valid rotated bounds. */
export function panCardCropPosition(
  width: number,
  height: number,
  ratio: number,
  zoom: number,
  rotation: number,
  startCx: number,
  startCy: number,
  deltaX: number,
  deltaY: number,
) {
  const t = cardCropTransform(width, height, ratio, zoom, 0.5, 0.5, rotation);
  const nextCx = startCx + deltaX;
  const nextCy = startCy + deltaY;
  const cu = clamp(nextCx * t.cos + nextCy * t.sin, -t.mu, t.mu);
  const cv = clamp(-nextCx * t.sin + nextCy * t.cos, -t.mv, t.mv);
  const cx = cu * t.cos - cv * t.sin;
  const cy = cu * t.sin + cv * t.cos;
  return {
    x: t.maxX > 1e-6 ? clamp(0.5 + cx / (2 * t.maxX), 0, 1) : 0.5,
    y: t.maxY > 1e-6 ? clamp(0.5 + cy / (2 * t.maxY), 0, 1) : 0.5,
  };
}

/** Source-pixel crop; x/y are positions across the available overflow, not screen pixels. */
export function cardCropRect(width: number, height: number, ratio: number, zoom: number, x: number, y: number) {
  const z = clamp(zoom, 1, 4);
  const w = Math.min(width, height * ratio) / z;
  const h = w / ratio;
  return { x: (width - w) * clamp(x, 0, 1), y: (height - h) * clamp(y, 0, 1), w, h };
}

/** Shared crop renderer for both live preview canvas and exported slot PNG. */
export function drawCardCrop(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  outW: number,
  outH: number,
  ratio: number,
  zoom: number,
  x: number,
  y: number,
  rotation = 0,
) {
  const t = cardCropTransform(img.naturalWidth, img.naturalHeight, ratio, zoom, x, y, rotation);
  ctx.clearRect(0, 0, outW, outH);
  ctx.save();
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(outW / 2, outH / 2);
  ctx.scale(outW / t.w, outH / t.h);
  ctx.translate(-t.cx, -t.cy);
  if (t.rad !== 0) ctx.rotate(t.rad);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.restore();
}

export function cropCardImage(img: HTMLImageElement, ratio: number, zoom: number, x: number, y: number, rotation = 0) {
  const canvas = document.createElement('canvas');
  canvas.width = ratio === 3 ? 1500 : 600;
  canvas.height = canvas.width / ratio;
  const ctx = canvas.getContext('2d')!;
  drawCardCrop(ctx, img, canvas.width, canvas.height, ratio, zoom, x, y, rotation);
  return canvas.toDataURL('image/png');
}

/** One renderer for both the live preview and the exported PNG. No external artwork. */
export async function renderPersonalCard(card: PersonalCard): Promise<HTMLCanvasElement> {
  const [banner, avatar] = await Promise.all([card.banner ? loadImageElement(card.banner) : null, card.avatar ? loadImageElement(card.avatar) : null]);
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  const W = 1500, pad = 72;
  canvas.width = W;
  const c = canvas.getContext('2d')!;
  const dark = card.template === 'vrc';
  const fg = dark ? '#f4f7fa' : '#17202a', muted = dark ? '#a7b6c7' : '#667784';
  const font = (size: number, bold = false) => `${bold ? 700 : 400} ${size}px "Segoe UI", "Yu Gothic", "Microsoft YaHei", sans-serif`;
  const lines = (text: string, size: number, maxWidth: number) => {
    c.font = font(size);
    const result: string[] = [];
    for (const paragraph of text.split('\n')) {
      let row = '';
      for (const char of Array.from(paragraph)) {
        if (row && c.measureText(row + char).width > maxWidth) { result.push(row); row = ''; }
        row += char;
      }
      result.push(row);
    }
    return result;
  };
  const bio = lines(card.bio, 34, W - pad * 2);
  const details = lines(card.details, 28, W - pad * 2);
  const note = lines(card.note, 28, W - pad * 2);
  const stats = lines(card.stats, 28, W - pad * 2);
  const link = lines(card.link, 30, W - pad * 2);
  const header = dark ? 0 : 112;
  canvas.height = Math.max(1180, header + 1400 + bio.length * 49 + details.length * 40 + note.length * 40 + stats.length * 40 + link.length * 42);
  c.fillStyle = dark ? '#171e29' : '#ffffff'; c.fillRect(0, 0, W, canvas.height);
  const text = (s: string, x: number, y: number, size: number, color = fg, bold = false, max = W - x - pad) => {
    c.fillStyle = color; c.font = font(size, bold); c.textBaseline = 'top'; c.fillText(s, x, y, max);
  };
  if (!dark) { text(card.name, pad, 20, 38, fg, true); text(card.heading, pad, 67, 25, muted); }
  c.save(); c.beginPath(); c.rect(0, header, W, 500); c.clip();
  if (banner) c.drawImage(banner, 0, header, W, 500);
  else {
    const g = c.createLinearGradient(0, header, W, header + 500);
    g.addColorStop(0, dark ? '#33436d' : '#c8dce8'); g.addColorStop(1, card.accent);
    c.fillStyle = g; c.fillRect(0, header, W, 500);
    c.strokeStyle = '#ffffff35'; c.lineWidth = 2;
    for (let i = 0; i < 5; i++) { c.beginPath(); c.arc(1150, header + 100, 150 + i * 95, 0, Math.PI * 2); c.stroke(); }
  }
  c.restore();
  if (dark) { c.fillStyle = card.accent; c.fillRect(0, 500, W, 4); }
  c.save(); c.beginPath(); c.arc(pad + 144, header + 485, 151, 0, Math.PI * 2);
  c.fillStyle = dark ? '#171e29' : '#fff'; c.fill();
  c.beginPath(); c.arc(pad + 144, header + 485, 138, 0, Math.PI * 2); c.clip();
  c.fillStyle = dark ? '#34435d' : '#dce6ed'; c.fillRect(pad, header + 340, 288, 288);
  if (avatar) c.drawImage(avatar, pad + 6, header + 347, 276, 276);
  else { c.textAlign = 'center'; text(Array.from(card.name)[0] || '?', pad + 144, header + 407, 120, fg, true, 250); c.textAlign = 'left'; }
  c.restore();
  const pill = dark ? card.status : card.action;
  if (pill) {
    c.font = font(28, true);
    const pw = Math.min(690, Math.max(180, c.measureText(pill).width + 64));
    c.beginPath(); c.roundRect(W - pad - pw, header + 530, pw, 64, 32);
    c.fillStyle = dark ? '#26374a' : `${card.accent}28`; c.fill();
    text(pill, W - pad - pw + 32, header + 547, 28, dark ? card.accent : fg, true, pw - 64);
  }
  let y = header + 668;
  text(card.name, pad, y, 54, fg, true); y += 74;
  text(card.handle, pad, y, 30, muted); y += 52;
  if (card.badge) { text(card.badge, pad, y, 28, dark ? card.accent : muted); y += 50; }
  if (dark && card.heading) { text(card.heading, pad, y, 26, muted); y += 44; }
  if (card.about) { text(card.about, pad, y, 25, muted, true); y += 44; }
  for (const row of bio) { text(row, pad, y, 34); y += 49; }
  y += 26;
  for (const row of link) { text(row, pad, y, 30, dark ? card.accent : '#1876bb'); y += 42; }
  for (const row of details) { text(row, pad, y, 28, muted); y += 40; }
  y += 28;
  c.fillStyle = dark ? '#ffffff18' : '#17202a18'; c.fillRect(pad, y, W - pad * 2, 1); y += 30;
  for (const row of stats) { text(row, pad, y, 28, fg, true); y += 40; }
  for (const row of note) { text(row, pad, y, 28, muted); y += 40; }
  // Trim to content: long biographies expand the card instead of being clipped.
  const result = document.createElement('canvas'); result.width = W; result.height = y + 64;
  const output = result.getContext('2d')!;
  output.beginPath(); output.roundRect(0, 0, W, result.height, 56); output.clip();
  output.drawImage(canvas, 0, 0);
  return result;
}

function cardDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('vrcpa-personal-card', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('draft');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function loadPersonalCard(): Promise<PersonalCard> {
  const db = await cardDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('draft').objectStore('draft').get('current');
      request.onsuccess = () => {
        const value = { ...DEFAULT_CARD };
        for (const key of Object.keys(value) as (keyof PersonalCard)[]) {
          if (typeof request.result?.[key] === 'string') (value as Record<string, string>)[key] = request.result[key];
        }
        if (value.template !== 'vrc' && value.template !== 'x') value.template = 'vrc';
        if (!/^#[0-9a-f]{6}$/i.test(value.accent)) value.accent = DEFAULT_CARD.accent;
        resolve(value);
      };
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}
export async function savePersonalCard(card: PersonalCard) {
  const db = await cardDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('draft', 'readwrite');
      tx.objectStore('draft').put(card, 'current');
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
