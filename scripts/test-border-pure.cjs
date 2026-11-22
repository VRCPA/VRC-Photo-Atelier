// 纪念边框纯函数测试（todo-71）：模板、元数据、布局规则、草稿清洗、折行。
require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');

const store = new Map();
global.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};

const T = require('../src/borders/template.ts');
const M = require('../src/borders/meta.ts');
const L = require('../src/borders/layout.ts');
const R = require('../src/borders/registry.ts');
const D = require('../src/borders/draft.ts');
const O = require('../src/borders/options.ts');
const X = require('../src/borders/draw/text.ts');

const SIZES = [
  [1920, 1080], [3000, 2000], [2048, 2048], [1080, 1350], [1080, 1920],
  [2560, 1080], [7680, 2160], [1000, 3000], [320, 240], [8000, 4500],
];
const SHORT_META = { world: 'Rooftop', author: 'Your name', date: '2026.11.21', time: '21:30', datetime: '2026.11.21 21:30', players: 'A、B、C', playerCount: '3', region: 'JP', resolution: '1920 × 1080', fileName: 'photo' };
const LONG_WORLD = '这是一个名字特别特别长的世界用于测试边框文字是否会溢出或者与其他元素重叠的情况🌙✨';
const LONG_META = {
  ...SHORT_META,
  world: LONG_WORLD,
  author: 'A very very long display name with emoji 🐱🐱🐱 and more words',
  players: 'Player one、Player two、プレイヤー三、玩家四号、Player five +25',
  camera: 'Model A Super Long Camera Name Edition',
  lens: 'Lens 24-70mm f/2.8 Long Name',
  exposure: '35mm  f/1.8  1/250s  ISO 200',
};

const ZH = { world: '世界', author: '拍摄者', date: '日期', time: '时间', datetime: '日期时间', camera: '相机', lens: '镜头', focal: '焦距', aperture: '光圈', shutter: '快门', iso: 'ISO', exposure: '曝光参数', players: '同房玩家', playerCount: '玩家人数', region: '地区', resolution: '分辨率', fileName: '文件名' };
const zhLabel = (k) => ZH[k];

test('template: basic tokens and fallbacks', () => {
  const meta = { world: 'W', datetime: '2026.11.21 21:30', author: 'A' };
  assert.equal(T.resolveTemplate('{world}', meta), 'W');
  assert.equal(T.resolveTemplate('{camera|world}', meta), 'W');
  assert.equal(T.resolveTemplate('{camera|lens}', meta), '');
  assert.equal(T.resolveTemplate('VRCPA', meta), 'VRCPA');
  assert.equal(T.resolveTemplate('Shot by {author}', meta), 'Shot by A');
  assert.equal(T.resolveTemplate('{abc} {world}', meta), '{abc} W');
  assert.equal(T.resolveTemplate('｛world｝', meta), 'W');
  assert.equal(T.resolveTemplate('{ world | date }', meta), 'W');
});

test('template: separators around empty tokens are cleaned', () => {
  assert.equal(T.resolveTemplate('{datetime}  ·  {author}', { datetime: 'D' }), 'D');
  assert.equal(T.resolveTemplate('{date} · {author}', { author: 'A' }), 'A');
  assert.equal(T.resolveTemplate('Shot · {date} · {author}', { author: 'A' }), 'Shot · A');
  assert.equal(T.resolveTemplate('{a1}', {}), '{a1}');
  assert.equal(T.resolveTemplate('{world} / {date} | {author}', { date: 'D' }), 'D');
  assert.equal(T.resolveTemplate('{world}、{author}、{date}', { world: 'W', date: 'D' }), 'W、D');
  assert.equal(T.resolveTemplate('{date} · {author}', {}), '');
  assert.equal(T.resolveTemplate('Shot by {author}', {}), '', 'all tokens empty hides the slot');
});

test('template: metadata values are never altered by separator cleanup', () => {
  assert.equal(T.resolveTemplate('{world} · {date}', { world: '- A / B -' }), '- A / B -');
  assert.equal(T.resolveTemplate('{world}', { world: '🌙 Moon · Lake ✨' }), '🌙 Moon · Lake ✨');
});

test('template: display <-> storage conversion', () => {
  assert.equal(T.templateToDisplay('{world|date} · {abc}', zhLabel), '{世界|日期} · {abc}');
  assert.equal(T.displayToTemplate('{世界|日期} · {abc}', zhLabel), '{world|date} · {abc}');
  assert.equal(T.displayToTemplate('｛世界｝', zhLabel), '{world}');
  assert.equal(T.displayToTemplate('{world}', zhLabel), '{world}');
  assert.equal(T.displayToTemplate('{iso}', zhLabel), '{iso}', 'English key wins over identical label');
  assert.deepEqual(T.templateTokens('{camera|world} {date} {world}'), ['camera', 'world', 'date']);
});

test('template: resolveSlotTexts honours hidden, defaultHidden and maxLength', () => {
  const style = {
    slots: [
      { id: 'a', labelKey: 'x', defaultTemplate: '{world}' },
      { id: 'b', labelKey: 'x', defaultTemplate: 'likes', defaultHidden: true },
      { id: 'c', labelKey: 'x', defaultTemplate: '{world}', maxLength: 3 },
    ],
  };
  assert.deepEqual(T.resolveSlotTexts(style, undefined, { world: '🌙🌙🌙🌙' }), { a: '🌙🌙🌙🌙', b: '', c: '🌙🌙🌙' });
  const state = { slots: { a: { hidden: true }, b: { hidden: false } }, options: {} };
  assert.deepEqual(T.resolveSlotTexts(style, state, { world: 'W' }), { a: '', b: 'likes', c: 'W' });
});

const vrcPhoto = {
  id: 'v', name: 'VRChat_2026-11-21_21-30-00.123_3840x2160.png', url: '', width: 3840, height: 2160,
  meta: { camera: '', lens: '', iso: 0, shutter: '', aperture: '', focalLength: '', format: 'PNG' },
  vrc: { world: 'Midnight Rooftop', author: 'Your name', takenAt: '2026-11-21T21:30:00', region: 'jp', players: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], sources: ['vrchat'] },
  mtime: 0,
};

test('meta: VRChat photo', () => {
  const m = M.extractBorderMeta(vrcPhoto, { w: 3840, h: 2160 }, 'dot');
  assert.equal(m.world, 'Midnight Rooftop');
  assert.equal(m.author, 'Your name');
  assert.equal(m.date, '2026.11.21');
  assert.equal(m.time, '21:30');
  assert.equal(m.datetime, '2026.11.21 21:30');
  assert.equal(m.players, 'p1、p2、p3、p4、p5 +2');
  assert.equal(m.playerCount, '7');
  assert.equal(m.region, 'JP');
  assert.equal(m.resolution, '3840 × 2160');
  assert.equal(m.fileName, 'VRChat_2026-11-21_21-30-00.123_3840x2160');
  assert.equal(m.camera, undefined);
  assert.equal(m.exposure, undefined);
});

test('meta: camera photo and normalisation', () => {
  const photo = { ...vrcPhoto, vrc: null, mtime: Date.UTC(2026, 0, 5, 12), name: 'a.jpg',
    meta: { camera: 'Model A', lens: 'Lens 23', iso: 200, shutter: '1/250', aperture: 'F2', focalLength: '23', format: 'JPEG' } };
  const m = M.extractBorderMeta(photo, null, 'dash');
  assert.equal(m.camera, 'Model A');
  assert.equal(m.lens, 'Lens 23');
  assert.equal(m.focal, '23mm');
  assert.equal(m.aperture, 'f/2');
  assert.equal(m.shutter, '1/250s');
  assert.equal(m.iso, 'ISO 200');
  assert.equal(m.exposure, '23mm  f/2  1/250s  ISO 200');
  assert.match(m.date, /^2026-01-0[45]$/);
  assert.equal(m.resolution, undefined);
  assert.equal(M.normalizeAperture('f/1.8'), 'f/1.8');
  assert.equal(M.normalizeAperture('1.80'), 'f/1.8');
  assert.equal(M.normalizeShutter('1/250s'), '1/250s');
  assert.equal(M.normalizeShutter('0.5'), '0.5s');
  assert.equal(M.normalizeFocal('35 mm'), '35mm');
});

test('meta: empty photo and date formats', () => {
  const bare = { ...vrcPhoto, vrc: null, name: 'x.png', meta: { camera: '-', lens: '', iso: 0, shutter: '', aperture: '', focalLength: '', format: '' } };
  assert.deepEqual(M.extractBorderMeta(bare, null, 'dot'), { fileName: 'x' });
  assert.deepEqual(M.extractBorderMeta(null, { w: 10, h: 20 }, 'dot'), { resolution: '10 × 20' });
  const d = new Date(2026, 10, 1, 9, 5);
  assert.equal(M.formatBorderDate(d, 'dot'), '2026.11.01');
  assert.equal(M.formatBorderDate(d, 'dash'), '2026-11-01');
  assert.equal(M.formatBorderDate(d, 'slash'), '2026/11/01');
  assert.equal(M.formatBorderDate(d, 'cjk'), '2026年11月1日');
  assert.equal(M.formatBorderTime(d), '09:05');
});

test('layout helpers: unit and aspect classes', () => {
  assert.equal(L.aspectClass(1920, 1080), 'landscape');
  assert.equal(L.aspectClass(2048, 2048), 'square');
  assert.equal(L.aspectClass(1080, 1920), 'portrait');
  assert.equal(L.aspectClass(7680, 2160), 'ultraWide');
  assert.equal(L.aspectClass(1000, 3000), 'ultraTall');
  assert.ok(Math.abs(L.borderUnit(1920, 1080) - 14.4) < 1e-9);
  assert.ok(Math.abs(L.borderUnit(1000, 3000) - 16) < 1e-9);
});

/** 每个选项的取值变化：默认 + 每个 choice / 开关反转 / 范围两端 / 色板首尾 */
function optionVariants(style) {
  const out = [{}];
  for (const o of style.options) {
    if (o.kind === 'choice') o.choices.forEach(c => out.push({ [o.id]: c.id }));
    if (o.kind === 'toggle') out.push({ [o.id]: !o.default });
    if (o.kind === 'range') out.push({ [o.id]: o.min }, { [o.id]: o.max });
    if (o.kind === 'color') out.push({ [o.id]: o.swatches[0] }, { [o.id]: o.swatches[o.swatches.length - 1] });
  }
  return out;
}

function compose(style, w, h, meta, options = {}) {
  const measure = X.createApproxMeasure();
  const state = { slots: {}, options };
  const params = {
    photoW: w, photoH: h, u: L.borderUnit(w, h), aspect: L.aspectClass(w, h),
    texts: T.resolveSlotTexts(style, state, meta), options: O.resolveStyleOptions(style, state), measure,
  };
  return style.layout(params);
}

test('layout: every registered style satisfies todo-70 §6 for all test sizes', () => {
  const styles = R.listBorderStyles();
  assert.ok(styles.length >= 1);
  for (const style of styles) {
    for (const [w, h] of SIZES) {
      for (const meta of [SHORT_META, LONG_META, {}]) {
        for (const options of optionVariants(style)) {
          const layout = compose(style, w, h, meta, options);
          const issues = L.validateLayout(layout, w, h);
          assert.deepEqual(issues, [], `${style.id} ${w}×${h} ${JSON.stringify(options)} ${meta === LONG_META ? 'long' : meta === SHORT_META ? 'short' : 'empty'}`);
          assert.ok(Number.isInteger(layout.width) && Number.isInteger(layout.height), `${style.id} ${w}×${h} canvas must be integer`);
        }
      }
    }
  }
});

test('layout: applyCanvasRatio pads to the requested ratio and keeps the photo', () => {
  const style = R.getBorderStyle('minimal');
  for (const [w, h] of SIZES) {
    const natural = compose(style, w, h, SHORT_META);
    for (const [ratio, r] of Object.entries(L.RATIO_VALUES)) {
      const { canvas, layout } = L.applyCanvasRatio(natural, ratio);
      assert.ok(Math.abs(canvas.w / canvas.h - r) / r < 0.005, `${w}×${h} ${ratio}: ${canvas.w}×${canvas.h}`);
      assert.ok(canvas.w >= natural.width && canvas.h >= natural.height);
      assert.deepEqual(L.validateLayout(layout, w, h), [], `${w}×${h} ${ratio}`);
    }
    const auto = L.applyCanvasRatio(natural, 'auto');
    assert.equal(auto.layout, natural);
  }
});

test('layout: output scale is clamped to side and area limits', () => {
  assert.deepEqual(L.computeOutputScale(4000, 3000), { scale: 1, clamped: false });
  assert.deepEqual(L.computeOutputScale(4000, 3000, 2000), { scale: 0.5, clamped: false });
  const side = L.computeOutputScale(40000, 1000);
  assert.ok(side.clamped && 40000 * side.scale <= L.MAX_OUTPUT_SIDE + 1e-6);
  const area = L.computeOutputScale(12000, 12000);
  assert.ok(area.clamped && 12000 * 12000 * area.scale ** 2 <= L.MAX_OUTPUT_AREA + 1);
});

test('layout: validateLayout reports violations', () => {
  const ok = { width: 120, height: 140, photo: { x: 10, y: 10, w: 100, h: 100 }, boxes: { t: { x: 10, y: 115, w: 100, h: 20 }, _card: { x: 0, y: 0, w: 120, h: 140 } }, photoRadius: 2, stampAnchorRect: { x: 10, y: 10, w: 100, h: 100 } };
  assert.deepEqual(L.validateLayout(ok, 100, 100), []);
  const bad = { ...ok, photo: { x: 10.5, y: 10, w: 99, h: 100 }, photoRadius: 5, boxes: { t: { x: 10, y: 100, w: 100, h: 50 }, u: { x: 10, y: 120, w: 100, h: 10 } } };
  const issues = L.validateLayout(bad, 100, 100).join('\n');
  for (const word of ['expected 100×100', 'not integer', 'photoRadius', 'box t overlaps the photo', 'box t is outside', 'boxes t and u overlap']) {
    assert.ok(issues.includes(word), word);
  }
});

test('options: sanitize and resolve against schema', () => {
  const style = R.getBorderStyle('minimal');
  assert.deepEqual(O.resolveStyleOptions(style, undefined), { paper: '#ffffff' });
  assert.deepEqual(O.resolveStyleOptions(style, { slots: {}, options: { paper: '#ABCDEF' } }), { paper: '#abcdef' });
  assert.deepEqual(O.resolveStyleOptions(style, { slots: {}, options: { paper: 'red' } }), { paper: '#ffffff' });
  const range = { kind: 'range', id: 'r', labelKey: 'x', default: 50, min: 0, max: 100, step: 5 };
  assert.equal(O.sanitizeOptionValue(range, 999), 100);
  assert.equal(O.sanitizeOptionValue(range, 52), 50);
  assert.equal(O.sanitizeOptionValue(range, NaN), undefined);
});

test('draft: sanitize garbage, bounds and unknown styles', () => {
  const def = D.createDefaultDraft();
  assert.deepEqual(D.sanitizeBorderDraft(null), def);
  assert.deepEqual(D.sanitizeBorderDraft('x'), def);
  const d = D.sanitizeBorderDraft({
    styleId: 'nope', photoId: 7, ratio: '2:1', dateFormat: 'cjk',
    perStyle: {
      minimal: { slots: { caption: { template: 'x'.repeat(900), hidden: 'yes' }, 'bad id!': { template: 'y' } }, options: { paper: '#zzzzzz', extra: 1 } },
      cameraBar: { slots: {}, options: { tone: 'dark', weird: { a: 1 } } },
      unknownStyle: { slots: { a: { template: 'b' } } },
    },
    stamp: { enabled: true, shape: 'star', anchor: 'tl', size: 999, color: 'blue', rotation: -90, ringTemplate: 5 },
  });
  assert.equal(d.styleId, R.defaultBorderStyleId());
  assert.equal(d.photoId, null);
  assert.equal(d.ratio, 'auto');
  assert.equal(d.dateFormat, 'cjk');
  assert.equal(d.perStyle.minimal.slots.caption.template.length, 500);
  assert.equal(d.perStyle.minimal.slots.caption.hidden, undefined);
  assert.equal(d.perStyle.minimal.slots['bad id!'], undefined);
  assert.deepEqual(d.perStyle.minimal.options, {});
  if (!R.isRegisteredBorderStyle('cameraBar')) assert.deepEqual(d.perStyle.cameraBar.options, { tone: 'dark' });
  assert.equal(d.perStyle.unknownStyle, undefined);
  assert.deepEqual(d.stamp, { ...D.DEFAULT_STAMP, enabled: true, anchor: 'tl', size: 160, rotation: -30 });
});

test('draft: load / save round trip and corrupted storage', async () => {
  store.set(D.BORDER_DRAFT_KEY, '{not json');
  assert.deepEqual(D.loadBorderDraft(), D.createDefaultDraft());
  const draft = { ...D.createDefaultDraft(), photoId: 'p1', ratio: '4:5' };
  D.saveBorderDraft(draft);
  D.flushBorderDraft();
  assert.deepEqual(D.loadBorderDraft(), draft);
});

test('text: wrap respects max lines, ellipsis and graphemes', () => {
  const m = X.createApproxMeasure();
  const font = '400 10px sans';
  assert.deepEqual(m.wrap('', font, 100, 3), []);
  assert.deepEqual(m.wrap('hello world', font, 1000, 3), ['hello world']);
  const lines = m.wrap(LONG_WORLD, font, 100, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines[1].endsWith('…'));
  for (const line of lines) assert.ok(m.width(line, font) <= 100 + 1e-6, line);
  const emoji = m.wrap('👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧👨‍👩‍👧', font, 25, 5);
  assert.ok(emoji.every(l => !l.includes('�')));
  assert.deepEqual(emoji, ['👨‍👩‍👧👨‍👩‍👧', '👨‍👩‍👧👨‍👩‍👧']);
  assert.deepEqual(m.wrap('a\nb', font, 100, 5), ['a', 'b']);
  assert.equal(X.ellipsize(s => s.length, 'abcdef', 4), 'abc…');
});

const S = require('../src/borders/stamp.ts');

test('stamp: stampRect stays inside canvas for all corners, shapes, sizes and test dimensions', () => {
  const styles = R.listBorderStyles();
  const anchors = ['tl', 'tr', 'bl', 'br'];
  const shapes = ['circle', 'oval', 'hex'];
  const stampSizes = [50, 100, 160];
  for (const style of styles) {
    for (const [w, h] of SIZES) {
      const u = L.borderUnit(w, h);
      const layout = compose(style, w, h, SHORT_META);
      const canvas = { x: 0, y: 0, w: layout.width, h: layout.height };
      for (const anchor of anchors) {
        for (const shape of shapes) {
          for (const size of stampSizes) {
            const r = S.stampRect({ anchorRect: layout.stampAnchorRect, canvas, anchor, shape, size, u });
            assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y) && r.w > 0 && r.h > 0, `${style.id} ${w}×${h} ${anchor} ${shape} ${size}`);
            assert.ok(r.x >= canvas.x - 1e-6 && r.y >= canvas.y - 1e-6, `top-left out: ${JSON.stringify(r)} vs ${JSON.stringify(canvas)}`);
            assert.ok(r.x + r.w <= canvas.x + canvas.w + 1e-6 && r.y + r.h <= canvas.y + canvas.h + 1e-6, `bottom-right out: ${JSON.stringify(r)} vs ${JSON.stringify(canvas)}`);
          }
        }
      }
    }
  }
});

global.window = global.window || {};
const B = require('../src/borders/batch.ts');

test('batch: buildBatchFilename cleans names, suffixes and extensions', () => {
  assert.equal(B.buildBatchFilename('VRChat_01.png', '_border', 'jpeg'), 'VRChat_01_border.jpg');
  assert.equal(B.buildBatchFilename('a/b:c*.png', '_mem', 'png'), 'a_b_c__mem.png');
  assert.equal(B.buildBatchFilename('shot.webp', '', 'webp'), 'shot.webp');
  assert.equal(B.buildBatchFilename('.png', '_b', 'png'), 'photo_b.png');
});

test('batch: 10 VRChat photos export sequentially with per-photo metadata and single dir pick', async () => {
  const photos = Array.from({ length: 10 }, (_, i) => ({
    ...vrcPhoto,
    id: `p${i}`,
    name: `shot_${i}.png`,
    vrc: { ...vrcPhoto.vrc, world: `World ${i}`, takenAt: `2026-11-${String(10 + i).padStart(2, '0')}T20:00:00` },
  }));
  let dirPicks = 0;
  let activeLoads = 0;
  let maxConcurrent = 0;
  let released = 0;
  const renderedWorlds = [];
  const writtenFiles = [];
  const progressEvents = [];

  const res = await B.runBorderBatchExport(
    {
      photos,
      style: R.getBorderStyle('cameraBar'),
      state: { slots: {}, options: {} },
      ratio: 'auto',
      dateFormat: 'dot',
      stamp: D.DEFAULT_STAMP,
      size: 'original',
      format: 'png',
      quality: 92,
      suffix: '_border',
      onProgress: (p) => progressEvents.push({ ...p }),
    },
    {
      chooseDirectory: async () => { dirPicks++; return 'C:/exports'; },
      loadFull: async (photo) => {
        activeLoads++;
        maxConcurrent = Math.max(maxConcurrent, activeLoads);
        return {
          image: {},
          w: 1920,
          h: 1080,
          release: () => { activeLoads--; released++; },
        };
      },
      render: async (req) => {
        renderedWorlds.push(`${req.meta.world}|${req.meta.date}`);
        return { canvas: { width: 10, height: 10 }, width: 10, height: 10, clamped: false };
      },
      encode: async () => new Blob(['ok']),
      writeFile: async (_blob, filename, targetDir) => {
        assert.equal(targetDir, 'C:/exports');
        writtenFiles.push(filename);
        return 'written';
      },
      yieldUi: async () => {},
    },
  );

  assert.equal(dirPicks, 1);
  assert.equal(maxConcurrent, 1);
  assert.equal(released, 10);
  assert.equal(res.status, 'done');
  assert.equal(res.written, 10);
  assert.deepEqual(res.failed, []);
  assert.equal(renderedWorlds[0], 'World 0|2026.11.10');
  assert.equal(renderedWorlds[9], 'World 9|2026.11.19');
  assert.equal(writtenFiles[0], 'shot_0_border.png');
  assert.equal(writtenFiles[9], 'shot_9_border.png');
  assert.equal(progressEvents[progressEvents.length - 1].done, 10);
});

test('batch: continues on single-photo failure and handles mid-batch cancel', async () => {
  const photos = [0, 1, 2, 3].map((i) => ({ ...vrcPhoto, id: `p${i}`, name: `img_${i}.png` }));
  const failedRes = await B.runBorderBatchExport(
    {
      photos,
      style: R.getBorderStyle('minimal'),
      state: { slots: {}, options: {} },
      ratio: 'auto',
      dateFormat: 'dot',
      stamp: D.DEFAULT_STAMP,
      size: '2048',
      format: 'jpeg',
      quality: 90,
      suffix: '_border',
    },
    {
      chooseDirectory: async () => 'C:/exports',
      loadFull: async (photo) => {
        if (photo.id === 'p1') throw new Error('ENOENT');
        return { image: {}, w: 1920, h: 1080, release: () => {} };
      },
      render: async () => ({ canvas: { width: 10, height: 10 }, width: 10, height: 10, clamped: false }),
      encode: async () => new Blob(['ok']),
      writeFile: async () => 'written',
      yieldUi: async () => {},
    },
  );
  assert.equal(failedRes.status, 'done');
  assert.equal(failedRes.written, 3);
  assert.equal(failedRes.failed.length, 1);
  assert.equal(failedRes.failed[0].name, 'img_1.png');

  // Mid-batch cancel after 2 photos
  const ctrl = new AbortController();
  let written = 0;
  const cancelRes = await B.runBorderBatchExport(
    {
      photos,
      style: R.getBorderStyle('minimal'),
      state: { slots: {}, options: {} },
      ratio: 'auto',
      dateFormat: 'dot',
      stamp: D.DEFAULT_STAMP,
      size: 'original',
      format: 'png',
      quality: 92,
      suffix: '_border',
      signal: ctrl.signal,
    },
    {
      chooseDirectory: async () => 'C:/exports',
      loadFull: async () => ({ image: {}, w: 1920, h: 1080, release: () => {} }),
      render: async () => ({ canvas: { width: 10, height: 10 }, width: 10, height: 10, clamped: false }),
      encode: async () => new Blob(['ok']),
      writeFile: async () => {
        written++;
        if (written === 2) ctrl.abort();
        return 'written';
      },
      yieldUi: async () => {},
    },
  );
  assert.equal(cancelRes.status, 'canceled');
  assert.equal(cancelRes.written, 2);

  // Cancel during directory picker
  const dirCancel = await B.runBorderBatchExport(
    {
      photos,
      style: R.getBorderStyle('minimal'),
      state: { slots: {}, options: {} },
      ratio: 'auto',
      dateFormat: 'dot',
      stamp: D.DEFAULT_STAMP,
      size: 'original',
      format: 'png',
      quality: 92,
      suffix: '_border',
    },
    {
      chooseDirectory: async () => null,
      loadFull: async () => { throw new Error('should not load'); },
    },
  );
  assert.equal(dirCancel.status, 'canceled');
  assert.equal(dirCancel.written, 0);
});
