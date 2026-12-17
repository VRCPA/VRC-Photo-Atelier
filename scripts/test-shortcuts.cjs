require('./test-ts-loader.cjs');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { resolveShortcut } = require('../src/app/shortcuts.ts');

const baseContext = {
  studioVisible: true,
  moduleMode: 'develop',
  activeTool: 'develop',
  guideActive: false,
  dialogOpen: false,
  targetIsTextField: false,
  targetInGuideCardButton: false,
};

function resolve(key, modifiers, context) {
  const event = { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, repeat: false, defaultPrevented: false };
  return resolveShortcut({ ...event, ...modifiers }, { ...baseContext, ...context });
}

const ctrl = { ctrlKey: true };
const meta = { metaKey: true };
const ctrlShift = { ...ctrl, shiftKey: true };
const shift = { shiftKey: true };
const alt = { altKey: true };
const more = { moduleMode: 'more' };
const livecam = { moduleMode: 'livecam' };
const crop = { activeTool: 'crop' };
const textField = { targetIsTextField: true };
const dialog = { dialogOpen: true };
const guideButton = { targetInGuideCardButton: true };
const action = (type, preventDefault = true, payload = {}) => ({ action: { type, ...payload }, preventDefault });

const cases = [
  ['an already handled F1', 'F1', { defaultPrevented: true }, {}, null],
  ['F1 in the studio', 'F1', {}, {}, action('openManual')],
  ['F1 in a text field', 'F1', {}, textField, action('openManual')],
  ['F1 outside the studio', 'F1', {}, { studioVisible: false }, null],
  ['F1 behind a dialog', 'F1', {}, dialog, action('none')],
  ['F1 during a guide', 'F1', {}, { guideActive: true }, action('none')],
  ['G in a text field', 'g', {}, textField, null],
  ['Ctrl+S behind a dialog', 's', ctrl, dialog, null],
  ['Space on a guide button', ' ', {}, guideButton, null],
  ['Enter on a guide button in crop', 'Enter', {}, { ...guideButton, ...crop }, null],
  ['Ctrl+, in More', ',', ctrl, more, action('openSettings')],
  ['G in More', 'g', {}, more, action('setModule', true, { mode: 'library' })],
  ['D in More', 'd', {}, more, action('setModule', true, { mode: 'develop' })],
  ['Shift+G in More', 'G', shift, more, null],
  ['Ctrl+Z in More', 'z', ctrl, more, null],
  ['F1 in LiveCam', 'F1', {}, livecam, action('openManual')],
  ['Ctrl+, in LiveCam', ',', ctrl, livecam, action('openSettings')],
  ['D in LiveCam', 'd', {}, livecam, null],
  ['G in LiveCam', 'g', {}, livecam, null],
  ['W in LiveCam', 'w', {}, livecam, null],
  ['R in LiveCam', 'r', {}, livecam, null],
  ['Y in LiveCam', 'y', {}, livecam, null],
  ['Space in LiveCam', ' ', {}, livecam, null],
  ['Ctrl+S in LiveCam', 's', ctrl, livecam, null],
  ['Ctrl+Z in LiveCam', 'z', ctrl, livecam, null],
  ['Ctrl+S', 's', ctrl, {}, action('save')],
  ['Meta+S', 's', meta, {}, action('save')],
  ['Ctrl+Shift+S', 'S', ctrlShift, {}, action('saveAll')],
  ['held Ctrl+S', 's', { ...ctrl, repeat: true }, {}, action('none')],
  ['held Ctrl+Shift+S', 'S', { ...ctrlShift, repeat: true }, {}, action('none')],
  ['Space', ' ', {}, {}, action('spaceDown')],
  ['held Space', ' ', { repeat: true }, {}, action('spaceDown')],
  ['Ctrl+=', '=', ctrl, {}, action('zoomIn')],
  ['Ctrl++', '+', ctrlShift, {}, action('zoomIn')],
  ['Ctrl+-', '-', ctrl, {}, action('zoomOut')],
  ['Ctrl+0', '0', ctrl, {}, action('zoomReset')],
  ['Ctrl+Shift+I', 'I', ctrlShift, {}, action('importPhotos')],
  ['Ctrl+Shift+E', 'E', ctrlShift, {}, action('openExport')],
  ['Ctrl+Shift+X', 'X', ctrlShift, {}, null],
  ['Alt', 'Alt', alt, {}, action('altDown')],
  ['Ctrl+Z', 'z', ctrl, {}, action('undo')],
  ['Ctrl+Shift+Z', 'Z', ctrlShift, {}, action('redo')],
  ['Ctrl+Y', 'y', ctrl, {}, action('redo')],
  ['Ctrl+Shift+C', 'C', ctrlShift, {}, action('copySettings')],
  ['Ctrl+Shift+V', 'V', ctrlShift, {}, action('pasteSettings')],
  ['Ctrl+J', 'j', ctrl, {}, null],
  ['backslash', '\\', {}, {}, action('bypassPreview', false)],
  ['Y', 'y', {}, {}, action('toggleSplit', false)],
  ['J', 'j', {}, {}, action('toggleClipping', false)],
  ['O', 'o', {}, {}, action('toggleMaskOverlay', false)],
  ['R', 'r', {}, {}, action('toggleCrop', false)],
  ['M', 'm', {}, {}, action('toggleMask', false)],
  ['W', 'w', {}, {}, action('toggleWhiteBalance', false)],
  ['Shift+G', 'G', shift, {}, action('setModule', false, { mode: 'library' })],
  ['Alt+D', 'd', alt, {}, action('setModule', false, { mode: 'develop' })],
  ['Z', 'z', {}, {}, action('zoomToggle100', false)],
  ['left bracket', '[', {}, {}, action('brushSmaller', false)],
  ['right bracket', ']', {}, {}, action('brushLarger', false)],
  ['Escape', 'Escape', {}, {}, action('escape', false)],
  ['Enter in crop', 'Enter', {}, crop, action('exitCrop', false)],
  ['Enter outside crop', 'Enter', {}, {}, null],
  ...[0, 1, 2, 3, 4, 5].map(stars => [
    'rating ' + stars, String(stars), {}, {}, action('rate', false, { stars }),
  ]),
  ['P', 'p', {}, {}, action('flag', false, { flag: 'picked' })],
  ['X', 'x', {}, {}, action('flag', false, { flag: 'rejected' })],
  ['U', 'u', {}, {}, action('flag', false, { flag: 'none' })],
  ['unassigned key', 'F12', {}, {}, null],
  ['Space on interactive control', ' ', {}, { targetIsInteractiveControl: true }, null],
  ['Space in Library', ' ', {}, { moduleMode: 'library' }, null],
  ['R in Library', 'r', {}, { moduleMode: 'library' }, null],
  ['Ctrl+Z in Library', 'z', ctrl, { moduleMode: 'library' }, null],
  ['rating when no photo', '5', {}, { hasPhoto: false }, null],
  ['flag when no photo', 'p', {}, { hasPhoto: false }, null],
  ['single key while menu open', 'p', {}, { menuOpen: true }, null],
];

for (const [name, key, modifiers, context, expected] of cases) {
  test(name, () => assert.deepEqual(resolve(key, modifiers, context), expected));
}
