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

/** Source-pixel crop; x/y are positions across the available overflow, not screen pixels. */
export function cardCropRect(width: number, height: number, ratio: number, zoom: number, x: number, y: number) {
  const z = Math.max(1, Math.min(4, zoom));
  const w = Math.min(width, height * ratio) / z;
  const h = w / ratio;
  return { x: (width - w) * Math.max(0, Math.min(1, x)), y: (height - h) * Math.max(0, Math.min(1, y)), w, h };
}

export function cropCardImage(img: HTMLImageElement, ratio: number, zoom: number, x: number, y: number) {
  const rect = cardCropRect(img.naturalWidth, img.naturalHeight, ratio, zoom, x, y);
  const canvas = document.createElement('canvas');
  canvas.width = ratio === 3 ? 1500 : 600;
  canvas.height = canvas.width / ratio;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, canvas.width, canvas.height);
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
