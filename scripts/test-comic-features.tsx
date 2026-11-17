import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@heroui/react';
import '../src/styles/app.css';
import { ComicCanvas, type ComicCanvasHandle, type ComicSelection } from '../src/components/comic/ComicCanvas';
import { PanelPicker } from '../src/components/comic/PanelPicker';
import { MoreFeaturesView } from '../src/components/more/MoreFeaturesView';
import { COMIC_TEMPLATES, createComicProject } from '../src/comic/templates';
import { computePanels } from '../src/comic/geometry';
import { createHistory, push, undo, redo, current } from '../src/comic/history';
import { useT } from '../src/i18n';
import { updateSettings } from '../src/settings/settings';
import { photoFromEntry } from '../src/workspace/workspace';
import type { ComicProject } from '../src/comic/types';
import type { PhotoItem } from '../src/types/editor';
import { createTextSample, runComicFeatureChecks } from './comic-feature-checks';

interface Harness {
  project: ComicProject; commits: number; selection: ComicSelection; active: boolean;
  frames: number;
  setProject: (project: ComicProject) => void; select: (selection: ComicSelection) => void;
  point: (id: string) => { x: number; y: number }; view: ComicCanvasHandle | null;
  openPicker: () => void; setPicker: (open: boolean) => void; setScene: (scene: 'image' | 'text' | 'shell') => void;
  setActive: (active: boolean) => void; undo: () => void; redo: () => void;
  appearance: (language: 'zh' | 'ja' | 'en', theme: 'light' | 'dark') => void;
}
declare global { interface Window { __comicTest: Harness; __featureResult: Awaited<ReturnType<typeof runComicFeatureChecks>> | { ok: false; error: string; stack?: string } } }

async function main() {
  const result = await runComicFeatureChecks(); window.__featureResult = result;
  const source = document.createElement('canvas'); source.width = 3840; source.height = 2160;
  const c = source.getContext('2d')!, g = c.createLinearGradient(0, 0, 3840, 2160);
  g.addColorStop(0, '#eaae6c'); g.addColorStop(.5, '#608ba5'); g.addColorStop(1, '#243e65'); c.fillStyle = g; c.fillRect(0, 0, 3840, 2160);
  c.fillStyle = '#f6df91'; c.beginPath(); c.arc(2850, 650, 320, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#2d5861'; c.beginPath(); c.moveTo(0, 2160); c.lineTo(1300, 650); c.lineTo(2400, 2160); c.fill();
  c.fillStyle = '#183b49'; c.beginPath(); c.moveTo(1500, 2160); c.lineTo(2900, 1050); c.lineTo(3840, 2160); c.fill();
  const src = source.toDataURL('image/jpeg', .92);
  const photos: PhotoItem[] = Array.from({ length: 1000 }, (_, i) => {
    const p = photoFromEntry({ rel: `sample-${i}.jpg`, name: `Image ${i + 1}`, size: 1, mtime: 1, hasSidecar: false, sidecar: null }, 'test');
    p.url = src; p.thumbUrl = src; p.width = 3840; p.height = 2160; return p;
  });
  const imageSample = createComicProject(COMIC_TEMPLATES[3]);
  Object.values(imageSample.panels).forEach((p, i) => { p.image = { photoId: photos[i].id, src: photos[i].url, naturalWidth: 3840, naturalHeight: 2160, scale: 1.7, rotation: i % 2 ? .15 : -.12, offset: { x: 0, y: 0 }, flipX: i % 2 === 1 }; });
  updateSettings({ language: 'zh', theme: 'light' });
  function HarnessApp() {
    const t = useT(), canvas = useRef<ComicCanvasHandle>(null);
    const [project, setProject] = useState(imageSample), [commits, setCommits] = useState(0), [selection, setSelection] = useState<ComicSelection>(null);
    const [history, setHistory] = useState(() => createHistory(imageSample)), [picker, setPicker] = useState(false), [scene, setScene] = useState<'image' | 'text' | 'shell'>('image');
    const [active, setActive] = useState(true);
    const frames = useRef(0);
    const latest = useRef(project); latest.current = project;
    useEffect(() => { document.documentElement.dataset.theme = 'light'; }, []);
    window.__comicTest = {
      project, commits, selection, active, view: canvas.current, get frames() { return frames.current; },
      setProject: p => { latest.current = p; setProject(p); }, select: setSelection,
      point: id => { const poly = computePanels(latest.current.page, latest.current.layout).get(id)!;
        const p = poly.reduce((sum, v) => ({ x: sum.x + v.x / poly.length, y: sum.y + v.y / poly.length }), { x: 0, y: 0 }); return canvas.current!.pageToScreen(p); },
      openPicker: () => setPicker(true), setPicker, setActive,
      setScene: next => { setScene(next); setSelection(null); const p = next === 'text' ? createTextSample() : imageSample; setProject(p); setHistory(createHistory(p)); setCommits(0); },
      undo: () => setHistory(previous => { const next = undo(previous); setProject(current(next)); return next; }),
      redo: () => setHistory(previous => { const next = redo(previous); setProject(current(next)); return next; }),
      appearance: (language, theme) => { updateSettings({ language, theme }); document.documentElement.dataset.theme = theme; },
    };
    return <div style={{ height: '100vh', display: 'flex', flexDirection: 'column', padding: 8, gap: 8, background: 'var(--app-bg)' }}>
      <div style={{ display: 'flex', gap: 8, flex: 'none' }}><Button size="sm" onPress={() => window.__comicTest.setScene('image')}>{t('comic.canvas')}</Button><Button size="sm" onPress={() => window.__comicTest.setScene('text')}>{t('comic.editText')}</Button><Button size="sm" onPress={() => setPicker(true)}>{t('comic.pickImage')}</Button></div>
      {scene === 'shell' ? <MoreFeaturesView photos={photos} active={active} /> : <div style={{ flex: 1, minHeight: 0 }}><ComicCanvas ref={canvas} project={project} photos={photos} active={active} selection={selection} onSelectionChange={setSelection} onRendered={() => { frames.current++; }} onChange={p => { latest.current = p; setProject(p); }} onCommit={p => { setProject(p); setHistory(h => push(h, p)); setCommits(n => n + 1); }} /></div>}
      <PanelPicker open={picker} photos={photos} onClose={() => setPicker(false)} onSelect={() => setPicker(false)} />
    </div>;
  }
  createRoot(document.getElementById('root')!).render(<HarnessApp />);
}
main().catch(error => { window.__featureResult = { ok: false, error: String(error), stack: error.stack }; console.error(error); });
