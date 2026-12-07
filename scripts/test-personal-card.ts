import { DEFAULT_CARD, cardCropRect, cardCropTransform, cropCardImage, panCardCropPosition, renderPersonalCard, loadPersonalCard, savePersonalCard } from '../src/cards/personalCard';
import { loadImageElement } from '../src/engine/imageLoader';

async function run() {
  const checks: string[] = [];
  const check = (ok: boolean, message: string) => { if (!ok) throw new Error(message); checks.push(message); };
  for (const [w, h] of [[3000, 1000], [1000, 3000], [500, 500]]) {
    for (const ratio of [1, 3]) for (const zoom of [1, 4]) for (const pos of [0, .5, 1]) {
      const r = cardCropRect(w, h, ratio, zoom, pos, pos);
      check(Math.abs(r.w / r.h - ratio) < .001 && r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h, `Crop bounds ${w}×${h}, ${ratio}:1, zoom ${zoom}, position ${pos}`);
    }
  }
  const img = document.createElement('canvas'); img.width = 900; img.height = 600;
  const c = img.getContext('2d')!;
  c.fillStyle = '#e85070'; c.fillRect(0, 0, 450, 600); c.fillStyle = '#458fe5'; c.fillRect(450, 0, 450, 600);
  const source = await loadImageElement(img.toDataURL());
  const banner = cropCardImage(source, 3, 1, .5, .5), avatar = cropCardImage(source, 1, 2, 0, .5);
  const bannerImg = await loadImageElement(banner), avatarImg = await loadImageElement(avatar);
  check(bannerImg.width === 1500 && bannerImg.height === 500, 'Banner exports at exactly 3:1');
  check(avatarImg.width === 600 && avatarImg.height === 600, 'Avatar crop is square');
  // Rotated crop bounds: all 4 crop corners stay within [0, w] x [0, h] for any angle/zoom/position.
  for (const [w, h] of [[3000, 1000], [1000, 3000], [500, 500]]) {
    for (const ratio of [1, 3]) for (const zoom of [1, 2.5, 4]) for (const deg of [0, 15, 37, 45, 90, 135, 180, 270, -22.5]) {
      for (const [px, py] of [[0, 0], [0.5, 0.5], [1, 1], [0, 1], [1, 0]] as const) {
        const t = cardCropTransform(w, h, ratio, zoom, px, py, deg);
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
          const vx = t.cx + (sx * t.w) / 2, vy = t.cy + (sy * t.h) / 2;
          const u = w / 2 + vx * t.cos + vy * t.sin;
          const v = h / 2 - vx * t.sin + vy * t.cos;
          if (!(u >= -1e-6 && u <= w + 1e-6 && v >= -1e-6 && v <= h + 1e-6)) {
            throw new Error(`Rotated crop out of bounds for ${w}×${h}, ${ratio}:1, zoom ${zoom}, deg ${deg}, pos (${px},${py})`);
          }
        }
      }
    }
  }
  checks.push('Rotated crop bounds stay strictly inside source image across all angles/ratios/zooms');
  const sampleImage = async (dataUrl: string) => {
    const im = await loadImageElement(dataUrl);
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    cv.getContext('2d')!.drawImage(im, 0, 0);
    return cv;
  };
  const pixel = (canvas: HTMLCanvasElement, x: number, y: number) => canvas.getContext('2d')!.getImageData(x, y, 1, 1).data;
  const rot90 = await sampleImage(cropCardImage(source, 1, 1, 0.5, 0.5, 90));
  check(pixel(rot90, 300, 60)[0] > 200 && pixel(rot90, 300, 540)[2] > 200, '90° clockwise moves left red half to top and right blue half to bottom');
  const rot180 = await sampleImage(cropCardImage(source, 1, 1, 0.5, 0.5, 180));
  check(pixel(rot180, 60, 300)[2] > 200 && pixel(rot180, 540, 300)[0] > 200, '180° swaps left/right halves');
  const rot270 = await sampleImage(cropCardImage(source, 1, 1, 0.5, 0.5, -90));
  check(pixel(rot270, 300, 60)[2] > 200 && pixel(rot270, 300, 540)[0] > 200, '-90° moves right blue half to top and left red half to bottom');
  for (const ratio of [1, 3]) {
    for (const deg of [15, 37, 45, -22.5, 135]) {
      for (const [px, py] of [[0, 0], [0.5, 0.5], [1, 1]] as const) {
        const cv = await sampleImage(cropCardImage(source, ratio, 1, px, py, deg));
        const expectedW = ratio === 3 ? 1500 : 600, expectedH = expectedW / ratio;
        check(cv.width === expectedW && cv.height === expectedH, `Rotated ${ratio}:1 crop at ${deg}° keeps exact export dimensions`);
        for (const [cx, cy] of [[0, 0], [cv.width - 1, 0], [0, cv.height - 1], [cv.width - 1, cv.height - 1]] as const) {
          check(pixel(cv, cx, cy)[3] === 255, `No transparent corner at (${cx},${cy}) for ${ratio}:1 ${deg}° pos (${px},${py})`);
        }
      }
    }
  }
  const panned = panCardCropPosition(900, 600, 3, 2, 37, 0, 0, 120, -80);
  check(panned.x >= 0 && panned.x <= 1 && panned.y >= 0 && panned.y <= 1, 'Rotated pan stays normalized within [0, 1]');
  const drafts = { ...DEFAULT_CARD, name: '星空 / Hoshi', banner, avatar, bio: '你好！\nまた会いましょう。\nSee you in another world.' };
  const dark = await renderPersonalCard(drafts), light = await renderPersonalCard({ ...drafts, template: 'x' });
  check(dark.width === 1500 && light.width === 1500, 'Both templates export 1500px width');
  check(pixel(dark, 20, 499)[0] === 232 && pixel(dark, 20, 501)[0] !== 232, 'VRChat banner occupies exactly 500px');
  check(pixel(light, 20, 611)[0] === 232 && pixel(light, 20, 613)[0] === 255, 'X banner occupies exactly 500px below header');
  const long = await renderPersonalCard({ ...drafts, bio: 'Long biography 这是长简介。'.repeat(60), note: 'END' });
  check(long.height > dark.height, 'Long biography grows card height');
  check(pixel(long, 750, long.height - 1)[3] === 255, 'Expanded card has opaque background through bottom');
  check(pixel(dark, 0, 0)[3] === 0 && pixel(light, 0, 0)[3] === 0, 'Export preserves rounded transparent corners');
  await savePersonalCard(drafts);
  const restored = await loadPersonalCard();
  check(JSON.stringify(restored) === JSON.stringify(drafts), 'Draft round-trips text and embedded cropped images');
  let failed = false;
  try { await renderPersonalCard({ ...drafts, banner: 'data:image/png;base64,invalid' }); } catch { failed = true; }
  check(failed, 'Broken image fails explicitly instead of silently exporting');
  const gallery = document.createElement('canvas'); gallery.width = 1520; gallery.height = Math.ceil(Math.max(dark.height, light.height) / 2) + 20;
  const g = gallery.getContext('2d')!; g.fillStyle = '#e4e8ed'; g.fillRect(0, 0, gallery.width, gallery.height);
  g.drawImage(dark, 5, 10, 750, dark.height / 2); g.drawImage(light, 765, 10, 750, light.height / 2);
  (window as any).__cardGallery = gallery.toDataURL();
  (window as any).__testResult = { ok: true, checks };
}
run().catch(error => { (window as any).__testResult = { ok: false, error: String(error) }; });
