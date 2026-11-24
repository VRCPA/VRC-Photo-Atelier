import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LiveCamOnboarding } from '../src/components/livecam/LiveCamOnboarding';
import { LiveCamStageOverlay } from '../src/components/livecam/LiveCamStageOverlay';
import { EMPTY_LIVECAM_STATUS, type LiveCamStatus } from '../src/livecam/types';
import { updateSettings } from '../src/settings/settings';
import '../src/styles/app.css';

const ready: LiveCamStatus = {
  ...EMPTY_LIVECAM_STATUS, supported: true, vrchat: 'ok', osc: 'ok', vrcCamera: 'ok', vl2: 'ok', rig: 'ok',
};
const cases = {
  vrchat: { ...ready, vrchat: 'fail' }, osc: { ...ready, osc: 'fail' }, camera: ready,
  preview: { ...ready, camera: 'on' }, waiting: { ...ready, camera: 'on' },
  frame: {
    ...ready, camera: 'on',
    spout: { state: 'receiving', sender: 'FakeSpout', width: 1920, height: 1080, fps: 30, error: null },
  },
} satisfies Record<string, LiveCamStatus>;
const onboarding = {
  vrchat: cases.vrchat, missing: { ...ready, osc: 'fail', vl2: 'fail', rig: 'fail' },
  osc: { ...ready, vl2: 'fail', rig: 'fail' }, ready,
} satisfies Record<string, LiveCamStatus>;

function Preview() {
  const [card, setCard] = useState<keyof typeof cases>('camera');
  const [requirements, setRequirements] = useState<keyof typeof onboarding>('ready');
  const [rig, setRig] = useState(true);
  const [locked, setLocked] = useState(false);
  const [edge, setEdge] = useState(false);
  const [open, setOpen] = useState(false);
  const [flash, setFlash] = useState(0);
  const [bypass, setBypass] = useState(false);
  const [small, setSmall] = useState(false);
  const [closed, setClosed] = useState(0);
  const close = () => { setOpen(false); setClosed((count) => count + 1); };
  return (
    <main style={{ background: 'var(--canvas)', color: 'var(--fg)', padding: 8 }}>
      <label>Theme <select id="theme" defaultValue="dark" onChange={(e) => { document.documentElement.dataset.theme = e.target.value; }}>
        <option>dark</option><option>light</option>
      </select></label>
      <label>Language <select id="language" defaultValue="zh" onChange={(e) => updateSettings({ language: e.target.value as 'zh' | 'en' | 'ja' })}>
        <option>zh</option><option>en</option><option>ja</option>
      </select></label>
      <label>Stage <select id="status" value={card} onChange={(e) => setCard(e.target.value as keyof typeof cases)}>
        {Object.keys(cases).map((key) => <option key={key}>{key}</option>)}
      </select></label>
      <label><input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} />Pointer locked</label>
      <label><input type="checkbox" checked={edge} onChange={(e) => setEdge(e.target.checked)} />At edge</label>
      <label><input type="checkbox" checked={!rig} onChange={(e) => setRig(!e.target.checked)} />Missing rig</label>
      <label><input id="small" type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} />640×360</label>
      <button onClick={() => setFlash(flash + 1)}>Flash</button>
      <div id="stage" onWheel={(e) => console.info('wheel', e.deltaY)}
        onContextMenu={(e) => { e.preventDefault(); console.info('contextmenu'); }}
        style={{
          position: 'relative', overflow: 'hidden', margin: '8px 0', width: small ? 640 : 960, height: small ? 360 : 540,
          background: card === 'frame' ? 'linear-gradient(145deg, #253b62, #8b6d94 55%, #d3a57d)' : 'var(--canvas)',
        }}>
        <LiveCamStageOverlay
          status={{ ...cases[card], rig: rig ? cases[card].rig : 'fail' }} preview={card !== 'preview'}
          hasFrame={card === 'frame'} pointerLocked={locked} atEdge={edge} flashKey={flash} bypass={bypass}
          onBypassChange={setBypass} onEnableCamera={() => setCard('waiting')}
          onEnablePreview={() => setCard('frame')} onOpenHelp={() => setOpen(true)}
        />
      </div>
      <label>Requirements <select value={requirements} onChange={(e) => setRequirements(e.target.value as keyof typeof onboarding)}>
        {Object.keys(onboarding).map((key) => <option key={key}>{key}</option>)}
      </select></label>
      <button id="show-guide" onClick={() => setOpen(true)}>Open guide</button>
      <output id="close-count"> {closed}</output>
      <LiveCamOnboarding open={open} status={onboarding[requirements]} onClose={close} onOpenManual={close} />
    </main>
  );
}

document.documentElement.dataset.theme = 'dark';
updateSettings({ language: 'zh' });
createRoot(document.getElementById('root')!).render(<Preview />);
