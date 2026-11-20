import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AiVisibilityModal } from '../src/components/AiVisibilityModal';
import { SettingsModal } from '../src/components/SettingsModal';
import { loadSettings, getSettings, updateSettings, useSettings } from '../src/settings/settings';
import type { PhotoAiPrivacy } from '../src/types/editor';
import { photoFromEntry, sanitizeAiPrivacy } from '../src/workspace/workspace';
import '@fontsource-variable/inter/wght.css';
import '../src/styles/app.css';

const source = document.createElement('canvas');
source.width = 320;
source.height = 180;
const ctx = source.getContext('2d')!;
ctx.fillStyle = '#70abce';
ctx.fillRect(0, 0, 320, 180);
ctx.fillStyle = '#d5592d';
ctx.fillRect(160, 0, 160, 180);
const sample = {
  ...photoFromEntry({ rel: 'fixture.png', name: 'fixture.png', size: 100, mtime: 1, hasSidecar: false }, 'fixture'),
  url: source.toDataURL(), width: 320, height: 180,
};

function Fixture() {
  const s = useSettings();
  const [showSettings, setShowSettings] = useState(true);
  const [showVisibility, setShowVisibility] = useState(false);
  const [aiPrivacy, setAiPrivacy] = useState<PhotoAiPrivacy>();
  (window as any).__mcpSettings.openVisibility = () => {
    setShowSettings(false);
    setShowVisibility(true);
  };
  useEffect(() => {
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.className = s.theme;
  }, [s.theme]);
  return <>
    <SettingsModal open={showSettings} onClose={() => {}} isDesktop workspace={null} initialTab="mcp"
      onBrowseDir={async () => null} onResetDone={() => {}} onDeleteTag={() => {}} />
    <AiVisibilityModal photo={showVisibility ? { ...sample, aiPrivacy } : null}
      onClose={() => setShowVisibility(false)} onSave={async (next) => { setAiPrivacy(sanitizeAiPrivacy(next)); return true; }} />
  </>;
}

await loadSettings();
(window as any).__mcpSettings = { getSettings, updateSettings };
createRoot(document.getElementById('root')!).render(<Fixture />);
