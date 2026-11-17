import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/app.css';
import { ComicInspector } from '../src/components/comic/ComicInspector';
import { ComicCanvas, type ComicSelection } from '../src/components/comic/ComicCanvas';
import { ComicToolbar } from '../src/components/comic/ComicToolbar';
import { querySystemFonts } from '../src/components/comic/systemFonts';
import { createComicProject, COMIC_TEMPLATES } from '../src/comic/templates';
import { createBubble } from '../src/comic/text/presets';
import { comicFontFamily, quoteFamily } from '../src/comic/text/layout';
import { canRedo, canUndo, createHistory, current, push, redo, undo } from '../src/comic/history';
import type { ComicProject } from '../src/comic/types';
import { exportComicPng } from '../src/comic/render';
import { updateSettings, type Locale } from '../src/settings/settings';

const initial = createComicProject(COMIC_TEMPLATES[2]);
const bubble = createBubble('thought', { x: initial.page.width / 2, y: initial.page.height / 3 });
bubble.text = 'え！？\nぼくには\nもう「せいぎ」\nがないというわけ！？';
bubble.style.size = 40;
bubble.size = { w: 560, h: 560 };
initial.texts = [bubble];
updateSettings({ language: 'ja', theme: 'dark' });
document.documentElement.dataset.theme = 'dark';

interface Harness {
  project: ComicProject; commits: number;
  appearance: (language: Locale, theme: 'light' | 'dark') => void;
  queryFonts: typeof querySystemFonts;
  fontFamily: typeof comicFontFamily; quoteFamily: typeof quoteFamily;
  undo: () => void; redo: () => void;
  reset: () => void;
  exportPng: () => Promise<number>;
}
declare global { interface Window { __inspectorTest: Harness } }

function HarnessApp() {
  const [project, setProject] = useState(initial), [selection, setSelection] = useState<ComicSelection>({ kind: 'text', id: bubble.id });
  const [commits, setCommits] = useState(0);
  const latest = useRef(project); latest.current = project;
  const history = useRef(createHistory(initial));
  const change = (next: ComicProject) => { latest.current = next; setProject(next); };
  const commit = () => { history.current = push(history.current, latest.current); setCommits(value => value + 1); };
  const restore = (direction: 'undo' | 'redo') => {
    history.current = direction === 'undo' ? undo(history.current) : redo(history.current);
    change(current(history.current));
  };
  window.__inspectorTest = {
    project, commits, queryFonts: querySystemFonts, fontFamily: comicFontFamily, quoteFamily,
    appearance: (language, theme) => { updateSettings({ language, theme }); document.documentElement.dataset.theme = theme; },
    undo: () => restore('undo'), redo: () => restore('redo'),
    reset: () => { change(structuredClone(initial)); history.current = createHistory(initial); setCommits(0); setSelection({ kind: 'text', id: bubble.id }); },
    exportPng: async () => (await exportComicPng(latest.current, new Map())).size,
  };
  return <div style={{ height: '100vh', padding: 8, background: 'var(--app-bg)' }}>
    <section className="comic-editor" style={{ height: '100%', background: 'var(--glass)', borderRadius: 18, overflow: 'hidden' }}>
      <ComicToolbar canUndo={canUndo(history.current)} canRedo={canRedo(history.current)} scale={.2} saved saveError={false}
        onUndo={() => restore('undo')} onRedo={() => restore('redo')} onTemplate={() => {}} onInsert={() => {}} onFit={() => {}}
        onZoomOut={() => {}} onZoomIn={() => {}} onActual={() => {}} onNew={() => {}} onExport={() => {}} />
      <div className="comic-stage">
        <ComicCanvas project={project} photos={[]} selection={selection} onSelectionChange={setSelection} onChange={change} onCommit={next => { change(next); commit(); }} />
        <ComicInspector project={project} selection={selection} onChange={change} onCommit={commit} onPickImage={() => {}} onSelect={setSelection} />
      </div>
    </section>
  </div>;
}
createRoot(document.getElementById('root')!).render(<HarnessApp />);
