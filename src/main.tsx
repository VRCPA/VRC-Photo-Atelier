import React, { useEffect, useSyncExternalStore } from 'react';
import ReactDOM from 'react-dom/client';
import { Toast } from '@heroui/react';
import { App } from './App';
import { LanguageSetup } from './components/LanguageSetup';
import { loadSettings, useSettings } from './settings/settings';
import { LOCALE_TAG } from './i18n';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/noto-sans-sc';
import '@fontsource-variable/noto-sans-jp';
import './styles/app.css';

const desktopPlatform = (window as any).vrcpa?.platform;
if (typeof desktopPlatform === 'string') {
  document.documentElement.dataset.platform = desktopPlatform;
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribeDark = (cb: () => void) => {
  darkQuery.addEventListener('change', cb);
  return () => darkQuery.removeEventListener('change', cb);
};

/** 应用外观与语言到 <html>（HeroUI 通过 data-theme / .dark 切换主题） */
function useDocumentTheme() {
  const s = useSettings();
  const systemDark = useSyncExternalStore(subscribeDark, () => darkQuery.matches);
  const theme = s.theme === 'system' ? (systemDark ? 'dark' : 'light') : s.theme;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.toggle('light', theme === 'light');
    root.style.colorScheme = theme;
    (window as any).vrcpa?.setWindowTheme?.(s.theme);
  }, [theme, s.theme]);
  useEffect(() => {
    document.documentElement.lang = LOCALE_TAG[s.language ?? 'en'];
  }, [s.language]);
}

const Root: React.FC = () => {
  useDocumentTheme();
  const s = useSettings();
  return (
    <>
      {s.language === null ? <LanguageSetup /> : <App />}
      <Toast.Provider placement="bottom" maxVisibleToasts={3} className="vrcpa-toasts" />
    </>
  );
};

loadSettings().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <Root />
    </React.StrictMode>
  );
});
