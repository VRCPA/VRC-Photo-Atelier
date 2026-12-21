require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const Module = require('node:module');
const { createDefaultParams } = require('../src/constants/defaults.ts');

// Exercise the hook's real event handlers with synchronous store updates, without a DOM renderer.
let rendering;
const hooks = {
  useMemo: fn => fn(),
  useState(initial) {
    const slots = rendering.slots;
    const index = rendering.index++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
  },
  useRef(initial) {
    const index = rendering.index++;
    return rendering.slots[index] ??= { current: initial };
  },
};
const load = Module._load;
let useCanvasInteraction, clampPan, zoomAroundPoint;
try {
  Module._load = function(name, parent, ...args) {
    if (name === 'react' && parent.filename.endsWith('useCanvasInteraction.ts')) return hooks;
    return load.call(this, name, parent, ...args);
  };
  ({ useCanvasInteraction } = require('../src/app/hooks/useCanvasInteraction.ts'));
  ({ clampPan, zoomAroundPoint } = require('../src/app/hooks/useViewport.ts'));
} finally {
  Module._load = load;
}

function setup(extra = {}) {
  let params = extra.params ?? createDefaultParams();
  const slots = [];
  const commits = [];
  let updates = 0;
  const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), setPointerCapture() {} };
  const options = {
    stageRef: { current: target }, engineRef: { current: null }, spaceDownRef: { current: false },
    panStartRef: { current: { x: 0, y: 0 } }, workSize: { w: 100, h: 100 }, outDims: { w: 100, h: 100 },
    viewportSize: { w: 100, h: 100 }, cssW: 100, cssH: 100, pan: { x: 0, y: 0 }, zoom: 1, isPanning: false,
    setPan() {}, setIsPanning() {}, setSplitPos() {}, activeMask: null, activeComp: null,
    isLightMask: false, cropMode: false, maskToolOn: false, brushOn: false,
    brush: { radius: 0.1, feather: 50, flow: 100, erase: false, straight: false },
    wbPickerActive: false, setWbPickerActive() {}, samplingColor: false, showToast() {}, ...extra,
    handleUpdateParams(patch) {
      const next = typeof patch === 'function' ? patch(params) : patch;
      if (!next) return;
      updates++;
      params = { ...params, ...next };
    },
    handleCommitHistory(label) { commits.push(label); },
  };
  function render() {
    rendering = { slots, index: 0 };
    const mask = params.masks.find(m => m.id === options.activeMask?.id);
    return useCanvasInteraction({ ...options, params, activeMask: mask ?? options.activeMask,
      activeComp: mask?.components.find(c => c.id === options.activeComp?.id) ?? options.activeComp });
  }
  function event(u = 0.5, v = 0.5, overrides = {}) {
    return { clientX: u * 100, clientY: v * 100, currentTarget: target, isPrimary: true, button: 0,
      pointerId: 1, type: 'pointerup', preventDefault() {}, stopPropagation() {}, ...overrides };
  }
  return {
    get params() { return params; }, get updates() { return updates; }, commits, event, render,
    down: (u, v) => render().handleCanvasPointerDown(event(u, v, { type: 'pointerdown' })),
    move: (u, v) => render().handleCanvasPointerMove(event(u, v, { type: 'pointermove' })),
    up: (u, v) => render().handleCanvasPointerUp(event(u, v)),
    start: (mode, u, v) => render().startHandleDrag(mode)(event(u, v, { type: 'pointerdown' })),
  };
}

function maskSetup(component, extra = {}) {
  const params = createDefaultParams();
  const comp = { id: 'c', strokes: [], ...component };
  const mask = { id: 'm', components: [comp] };
  params.masks = [mask];
  return setup({ params, activeMask: mask, activeComp: comp, maskToolOn: true, ...extra });
}

test('crop canvas clicks, stationary handle moves and boundary drags do not update or commit', () => {
  const h = setup({ cropMode: true });
  h.down(0.75, 0.5);
  h.up(0.75, 0.5);
  h.start('crop-move', 0.5, 0.5);
  h.move(0.5, 0.5);
  h.move(0.75, 0.75); // A full-image crop cannot move farther toward the edge.
  h.up(0.75, 0.75);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
});

test('zero-displacement crop resizing preserves exact dimensions without floating point drift', () => {
  const params = createDefaultParams();
  params.crop = { ...params.crop, x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
  const h = setup({ params, cropMode: true });
  h.start('crop-e', 0.4, 0.25);
  h.move(0.4, 0.25);
  h.up(0.4, 0.25);
  assert.equal(h.params.crop, params.crop);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
});

test('real crop and straighten changes commit once and reset the gesture flag', () => {
  const h = setup({ cropMode: true });
  h.start('crop-e', 1, 0.5);
  h.move(0.8, 0.5);
  h.up(0.8, 0.5);
  assert.equal(h.params.crop.w, 0.8);
  assert.equal(h.commits.length, 1);
  h.start('crop-e', 0.8, 0.5);
  h.up(0.8, 0.5);
  assert.equal(h.commits.length, 1);
  h.down(0.75, 0.5);
  h.move(0.75, 0.75);
  h.up(0.75, 0.75);
  assert.equal(h.params.crop.straighten, -45);
  assert.equal(h.commits.length, 2);
});

test('straighten movements below its rounding threshold leave the gesture clean', () => {
  const h = setup({ cropMode: true });
  h.down(0.75, 0.5);
  h.move(0.75, 0.50001);
  h.up(0.75, 0.50001);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
});

test('moving a crop back to its start restores the exact initial rectangle', () => {
  const params = createDefaultParams();
  params.crop = { ...params.crop, x: 0.1, y: 0.1, w: 0.3, h: 0.3 };
  const h = setup({ params, cropMode: true });
  h.start('crop-e', 0.4, 0.25);
  h.move(0.5, 0.25);
  h.move(0.4, 0.25);
  h.up(0.4, 0.25);
  assert.deepEqual(h.params.crop, params.crop);
  assert.equal(h.commits.length, 1); // The history reducer deduplicates the final restored state.
});

test('crop pointer interactions prevent default browser drag and move rotated crops past the old 1/k cage', () => {
  const params = createDefaultParams();
  params.crop = { ...params.crop, rotate90: 90, straighten: 18.4, x: 0.25, y: 0.25, w: 0.4, h: 0.4 };
  const h = setup({ params, cropMode: true, workSize: { w: 7680, h: 4320 }, outDims: { w: 4320, h: 7680 }, cssW: 90, cssH: 160 });
  let handlePrevented = 0;
  h.render().startHandleDrag('crop-move')(h.event(0.5, 0.5, { type: 'pointerdown', preventDefault() { handlePrevented++; } }));
  assert.equal(handlePrevented, 1);
  h.move(0.25, 0.05);
  h.up(0.25, 0.05);
  assert.equal(h.params.crop.space, 'canvas');
  assert.ok(h.params.crop.y < 0.1, `expected rotated small crop to move above 0.169 cage, got y=${h.params.crop.y}`);
  assert.equal(h.render().cropK, 1);

  let rotatePrevented = 0;
  h.render().handleCanvasPointerDown(h.event(0.8, 0.5, { type: 'pointerdown', preventDefault() { rotatePrevented++; } }));
  assert.equal(rotatePrevented, 1);
  h.move(0.8, 0.7);
  h.up(0.8, 0.7);
  assert.notEqual(h.params.crop.straighten, 18.4);
});

test('mask handle clicks and identical patches do not update or commit; changed shapes do', () => {
  const h = maskSetup({ type: 'linear', x1: 0.25, y1: 0.25, x2: 0.75, y2: 0.75 });
  h.start('linear-p1', 0.25, 0.25);
  h.up(0.25, 0.25);
  h.start('linear-p1', 0.25, 0.25);
  h.move(0.25, 0.25);
  h.up(0.25, 0.25);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
  h.start('linear-p1', 0.25, 0.25);
  const move = h.render().handleCanvasPointerMove;
  move(h.event(0.5, 0.25));
  move(h.event(0.5, 0.25)); // A second event before React renders must compare against live parameters.
  h.up(0.5, 0.25);
  assert.equal(h.updates, 1);
  assert.equal(h.params.masks[0].components[0].x1, 0.5);
  assert.equal(h.commits.length, 1);
  h.start('linear-p1', 0.5, 0.25);
  h.up(0.5, 0.25);
  assert.equal(h.commits.length, 1);
});

test('a brush click still commits its initial stroke and pointerup extends a straight line', () => {
  const h = maskSetup({ type: 'brush' }, { brushOn: true });
  h.down(0.25, 0.25);
  h.up(0.25, 0.25);
  assert.equal(h.params.masks[0].components[0].strokes.length, 1);
  assert.equal(h.commits.length, 1);
  const line = maskSetup({ type: 'brush' }, { brushOn: true, isLightMask: true,
    brush: { radius: 0.1, feather: 50, flow: 100, erase: false, straight: true } });
  line.down(0.25, 0.25);
  line.up(0.75, 0.75);
  assert.deepEqual(line.params.masks[0].components[0].strokes[0].points,
    [{ x: 0.25, y: 0.25 }, { x: 0.75, y: 0.75 }]);
  assert.equal(line.commits.length, 1);
});

test('radial handles clamped at their minimum radius do not commit', () => {
  const h = maskSetup({ type: 'radial', cx: 0.5, cy: 0.5, rx: 0.01, ry: 0.1, feather: 20 });
  h.start('radial-rx', 0.51, 0.5);
  h.move(0.505, 0.5);
  h.up(0.505, 0.5);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
});

test('missing active components cannot mark a brush gesture as mutated', () => {
  const h = setup({ brushOn: true });
  h.down(0.25, 0.25);
  h.move(0.75, 0.75);
  h.up(0.75, 0.75);
  assert.equal(h.updates, 0);
  assert.deepEqual(h.commits, []);
});

test('clampPan and zoomAroundPoint keep zoomed images within viewport bounds', () => {
  assert.deepEqual(clampPan({ x: 500, y: -300 }, 1, 800, 600, { w: 800, h: 700 }), { x: 0, y: 0 });
  assert.deepEqual(clampPan({ x: 500, y: -500 }, 2, 800, 600, { w: 800, h: 700 }), { x: 400, y: -250 });
  assert.deepEqual(clampPan({ x: 150, y: 200 }, 1.25, 800, 500, { w: 800, h: 700 }), { x: 100, y: 0 });
  // Zooming from 1x to 2x around an off-center cursor keeps the focus point clamped in view.
  const zoomed = zoomAroundPoint({ x: 200, y: 100 }, 1, 2, { x: 0, y: 0 }, 800, 600, { w: 800, h: 700 });
  assert.deepEqual(zoomed, { x: -200, y: -100 });
  // Dragging while panning clamps pan through the same clampPan function.
  let panned = null;
  const h = setup({ zoom: 2, isPanning: true, viewportSize: { w: 100, h: 100 }, cssW: 100, cssH: 100, setPan: p => { panned = p; } });
  h.move(5, -5); // clientX=500, clientY=-500 -> clamped to maxX=50, maxY=50
  assert.deepEqual(panned, { x: 50, y: -50 });
});
