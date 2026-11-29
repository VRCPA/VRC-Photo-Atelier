import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TopBar } from '../src/app/TopBar';
import { DEFAULT_SETTINGS } from '../src/settings/settings';
import type { ModuleMode } from '../src/types/editor';
import '../src/styles/app.css';

function Harness() {
  const [mode, setMode] = useState<ModuleMode>('library');
  const [enabled, setEnabled] = useState(true);
  const manual = useRef<HTMLButtonElement>(null);
  const preset = useRef<HTMLInputElement>(null);
  Object.assign(window, { glassTest: { setMode, setEnabled, mode } });
  return <div className="vrcpa-shell" style={{ minHeight: '100vh' }}>
    <TopBar workspace={null} wsBusy={false} loadWorkspace={async () => {}} manualTrigger={manual}
      openManual={() => {}} moduleMode={mode} setModuleMode={setMode} liveCamEnabled={enabled}
      liveCamOn={false} lastAutoSave={null} settings={DEFAULT_SETTINGS} handleImportClick={async () => {}}
      dirtyCount={0} currentDirty={false} handleSaveCurrent={() => {}} hasPhoto={false}
      presetInputRef={preset} openExport={() => {}} aiBusy={false} aiActivity={null}
      setSettingsTab={() => {}} setSettingsOpen={() => {}} />
  </div>;
}
document.documentElement.dataset.theme = 'dark';
createRoot(document.getElementById('root')!).render(<Harness />);
