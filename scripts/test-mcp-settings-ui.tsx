import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { SettingsModal } from '../src/components/SettingsModal';
import { loadSettings, getSettings, updateSettings, useSettings } from '../src/settings/settings';
import '@fontsource-variable/inter/wght.css';
import '../src/styles/app.css';

function Fixture() {
  const s = useSettings();
  useEffect(() => {
    document.documentElement.dataset.theme = s.theme;
    document.documentElement.className = s.theme;
  }, [s.theme]);
  return <SettingsModal open onClose={() => {}} isDesktop workspace={null} initialTab="mcp"
    onBrowseDir={async () => null} onResetDone={() => {}} onDeleteTag={() => {}} />;
}

await loadSettings();
(window as any).__mcpSettings = { getSettings, updateSettings };
createRoot(document.getElementById('root')!).render(<Fixture />);
