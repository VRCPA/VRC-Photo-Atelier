// Drive real component handlers with persistent refs; no DOM or client is launched.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const ts = require('typescript');

function controlsHarness() {
  const refs = [];
  let cursor = 0;
  const react = {
    memo: component => component,
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useId: () => 'control-id',
    useRef: current => refs[cursor++] ??= { current },
    useEffect() {}, // Canvas drawing and CSS effects do not affect commit decisions.
  };
  const modules = {
    react: { ...react, default: react },
    '../i18n': { useT: () => (key, args = {}) => `${key}${args.label ?? args.title ?? ''}` },
    './ui': { Tip: 'Tip', TipTrigger: 'TipTrigger' },
    './ProSlider': { ProSlider: 'ProSlider' },
  };
  return {
    load(file) {
      const filename = path.resolve(__dirname, '..', file), module = { exports: {} };
      const { outputText } = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
        fileName: filename,
      });
      vm.runInNewContext(outputText, { module, exports: module.exports, require: name => {
        assert.ok(name in modules, `unexpected dependency: ${name}`);
        return modules[name];
      } }, { filename });
      return module.exports;
    },
    render(component, props) { cursor = 0; return component(props); },
  };
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return undefined;
  if (predicate(node)) return node;
  for (const child of node.props?.children ?? []) {
    const found = find(child, predicate);
    if (found) return found;
  }
}

function sliderFixture(extra = {}) {
  const harness = controlsHarness();
  const { ProSlider } = harness.load('src/components/ProSlider.tsx');
  const changes = [], commits = [];
  const props = { label: 'Exposure', value: 0, min: 0, max: 100,
    onChange: value => { changes.push(value); props.value = value; },
    onCommit: label => commits.push(label), ...extra };
  const target = { value: String(props.value), style: { setProperty() {} } };
  let tree;
  const fixture = {
    changes, commits,
    render() { tree = harness.render(ProSlider, props); },
    change(value) {
      target.value = String(value);
      find(tree, node => node.type === 'input').props.onChange({ target, currentTarget: target });
    },
    pointerUp() { find(tree, node => node.type === 'input').props.onPointerUp({ currentTarget: target }); },
    keyUp(key) { find(tree, node => node.type === 'input').props.onKeyUp({ currentTarget: target, key }); },
    reset() { find(tree, node => node.props.className === 'pro-slider-row').props.onDoubleClick(); },
  };
  fixture.render();
  return fixture;
}

test('slider empty clicks, boundary keys and identical change values do not submit', () => {
  const f = sliderFixture();
  f.pointerUp();
  for (const key of ['ArrowLeft', 'ArrowDown', 'Home']) f.keyUp(key);
  f.change(0);
  f.pointerUp();
  assert.equal(f.changes.length, 0);
  assert.equal(f.commits.length, 0);
});

test('slider drags and keyboard changes submit once, including events before a render', () => {
  const f = sliderFixture({ min: -4, max: 4, step: 0.01 });
  f.change(0.25);
  f.change(0.25);
  assert.deepEqual(f.changes, [0.25]);
  f.pointerUp();
  f.pointerUp();
  f.keyUp('ArrowRight');
  assert.deepEqual(f.commits, ['Exposure +0.25']);
  f.render();
  f.change(0.26);
  f.keyUp('ArrowRight');
  f.keyUp('ArrowRight');
  f.render();
  f.change(0.5);
  f.keyUp('PageUp');
  assert.deepEqual(f.commits, ['Exposure +0.25', 'Exposure +0.26', 'Exposure +0.50']);
});

test('slider double-click resets once and does not leave a pending commit', () => {
  const f = sliderFixture({ value: 20 });
  f.reset();
  f.pointerUp();
  f.reset();
  f.render();
  f.reset();
  assert.deepEqual(f.changes, [0]);
  assert.deepEqual(f.commits, ['common.resetValueExposure']);
});

function wheelFixture(initial = { hue: 0, sat: 50, lum: 10 }) {
  const harness = controlsHarness();
  const { ColorWheels } = harness.load('src/components/ColorWheels.tsx');
  const grading = { shadows: initial, midtones: initial, highlights: initial, global: initial, blending: 50, balance: 0 };
  const parent = harness.render(ColorWheels, { grading, onChange() {}, onCommit() {} });
  const wheel = find(parent, node => typeof node.type === 'function');
  const changes = [], commits = [];
  const props = { ...wheel.props,
    onChange: state => { changes.push(state); props.state = state; },
    onCommit: label => commits.push(label) };
  const target = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 108, height: 108 }), setPointerCapture() {} };
  let canvas;
  const f = {
    changes, commits,
    render() { canvas = find(harness.render(wheel.type, props), node => node.type === 'canvas'); },
    pointer(kind, x, y) { canvas.props[`onPointer${kind}`]({ pointerId: 1, currentTarget: target, clientX: x, clientY: y }); },
    reset() { canvas.props.onDoubleClick(); },
  };
  f.render();
  return f;
}

test('wheel clicks at the current puck and moves without dragging do not submit', () => {
  const f = wheelFixture();
  f.pointer('Move', 54, 78);
  f.pointer('Down', 78, 54);
  f.pointer('Up', 78, 54);
  f.pointer('Up', 78, 54);
  assert.equal(f.changes.length, 0);
  assert.equal(f.commits.length, 0);
});

test('wheel pointer-down changes and drags submit once and retain the latest state', () => {
  const f = wheelFixture();
  f.pointer('Down', 54, 78);
  f.pointer('Move', 54, 78);
  assert.equal(f.changes.length, 1);
  assert.equal(f.changes[0].hue, 90);
  assert.equal(f.changes[0].lum, 10);
  f.pointer('Up', 54, 78);
  f.pointer('Up', 54, 78);
  assert.equal(f.commits.length, 1);
  f.render();
  f.pointer('Down', 54, 78);
  f.pointer('Move', 30, 54);
  f.render();
  f.pointer('Up', 30, 54);
  assert.equal(f.changes.length, 2);
  assert.equal(f.changes[1].hue, 180);
  assert.equal(f.commits.length, 2);
});

test('wheel reset submits a real reset once and skips an already neutral wheel', () => {
  const f = wheelFixture();
  f.reset();
  f.reset();
  f.render();
  f.reset();
  assert.equal(f.changes.length, 1);
  assert.equal(f.changes[0].sat, 0);
  assert.equal(f.changes[0].lum, 0);
  assert.equal(f.commits.length, 1);
  const neutral = wheelFixture({ hue: 0, sat: 0, lum: 0 });
  neutral.reset();
  assert.equal(neutral.changes.length, 0);
  assert.equal(neutral.commits.length, 0);
});
