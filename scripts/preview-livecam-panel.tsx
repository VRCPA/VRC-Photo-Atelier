import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LiveCamControlPanel } from '../src/components/livecam/LiveCamControlPanel';
import { EMPTY_LIVECAM_STATUS, type LiveCamStatus, type LiveLens } from '../src/livecam/types';
import { updateSettings } from '../src/settings/settings';
import '../src/styles/app.css';

const unknown = { ...EMPTY_LIVECAM_STATUS, supported: true };
const ready: LiveCamStatus = { ...unknown, vrchat: 'ok', osc: 'ok', vrcCamera: 'ok', vl2: 'ok', rig: 'ok' };
const streaming: LiveCamStatus = {
  ...ready, camera: 'on', takeover: true,
  lensRanges: { zoomMin: 35, zoomMax: 300, apertureMin: 1.4, apertureMax: 22, exposureRange: 3 },
  spout: { state: 'receiving', sender: 'FakeSpout', width: 1920, height: 1080, fps: 30, error: null },
};
const cases: Record<string, LiveCamStatus> = {
  unknown, vrchat: { ...unknown, vrchat: 'fail' }, osc: { ...ready, osc: 'fail' },
  vl2: { ...ready, vl2: 'fail' }, rig: { ...ready, rig: 'fail' },
  ready, streaming, opening: { ...ready, camera: 'opening' },
};

function Preview() {
  const [mode, setMode] = useState('ready');
  const [status, setStatus] = useState(ready);
  const [preview, setPreview] = useState(true);
  const [autoEdit, setAutoEdit] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [speed, setSpeed] = useState(50);
  const [lens, setLens] = useState<LiveLens>({ zoom: 0.32, aperture: 0.45, exposure: 0.5 });
  const [message, setMessage] = useState('');
  const event = (name: string, value: unknown) => {
    console.info(name, value);
    setMessage(`${name}: ${JSON.stringify(value)}`);
  };

  return (
    <main style={{ background: 'var(--canvas)', color: 'var(--fg)', padding: 8 }}>
      <label>Theme <select id="theme" defaultValue="dark" onChange={(e) => { document.documentElement.dataset.theme = e.target.value; }}>
        <option>dark</option><option>light</option>
      </select></label>
      <label>Language <select id="language" defaultValue="zh" onChange={(e) => updateSettings({ language: e.target.value as 'zh' | 'en' | 'ja' })}>
        <option>zh</option><option>en</option><option>ja</option>
      </select></label>
      <label>Status <select id="status" value={mode} onChange={(e) => { setMode(e.target.value); setStatus(cases[e.target.value]); }}>
        {Object.keys(cases).map((name) => <option key={name}>{name}</option>)}
      </select></label>
      <output style={{ marginLeft: 8 }}>{message}</output>
      {[1184, 1440, 1920].map((width) => (
        <div key={width} data-width={width} style={{ width, marginTop: 12 }}>
          <LiveCamControlPanel
            status={status} canCapture={status.camera === 'on'} capturing={capturing}
            onCapture={() => { event('shutter', true); setCapturing(true); setTimeout(() => setCapturing(false), 600); }}
            autoEdit={autoEdit} onAutoEditChange={(v) => { setAutoEdit(v); event('autoEdit', v); }}
            takeoverBusy={false} onTakeoverChange={(v) => { setStatus({ ...status, takeover: v }); event('takeover', v); }}
            moveEnabled={status.rig === 'ok'} onJoystick={(v) => event('joystick', v)}
            onLift={(v) => event('lift', v)} onLook={(dir, pressed) => event('look', { dir, pressed })}
            speedSlider={speed} onSpeedSliderChange={(v) => { setSpeed(v); event('speed', v); }}
            onRollChange={(v) => event('roll', v)}
            lensEnabled={status.vl2 === 'ok'} lens={lens}
            onLensChange={(patch) => { setLens({ ...lens, ...patch }); event('lens', patch); }}
            cameraBusy={status.camera === 'opening'}
            onCameraChange={(on) => { setStatus({ ...status, camera: on ? 'on' : 'off' }); event('camera', on); }}
            preview={preview} onPreviewChange={(on) => { setPreview(on); event('preview', on); }}
            onResetPose={() => event('resetPose', true)} onOpenHelp={() => event('help', true)}
          />
          <p>{width} px</p>
        </div>
      ))}
    </main>
  );
}

document.documentElement.dataset.theme = 'dark';
updateSettings({ language: 'zh' });
createRoot(document.getElementById('root')!).render(<Preview />);
