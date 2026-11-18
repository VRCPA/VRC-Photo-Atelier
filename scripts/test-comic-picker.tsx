import { createRoot } from 'react-dom/client';
import '../src/styles/app.css';
import { ComicEditor } from '../src/components/comic/ComicEditor';
import { createComicProject, COMIC_TEMPLATES } from '../src/comic/templates';
import { createBubble } from '../src/comic/text/presets';
import { flushComicSaves, loadComicProject, saveComicProject } from '../src/comic/storage';
import { photoFromEntry } from '../src/workspace/workspace';
import { updateSettings } from '../src/settings/settings';
import { t } from '../src/i18n';

async function main() {
  updateSettings({ language: 'ja', theme: 'dark' });
  document.documentElement.dataset.theme = 'dark';
  const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 480;
  const ctx = canvas.getContext('2d')!;
  const photos = ['Sakura', 'Hana', 'Ren'].map((name, i) => {
    ctx.fillStyle = ['#677b94', '#aa8166', '#657f72'][i]; ctx.fillRect(0, 0, 640, 480);
    ctx.fillStyle = '#ffffff'; ctx.font = '40px sans-serif'; ctx.fillText(name, 50, 100);
    const photo = photoFromEntry({ rel: `sample-${i}.png`, name: `sample-${i}.png`, size: 1, mtime: i + 1, sidecar: null }, 'test');
    photo.url = canvas.toDataURL(); photo.thumbUrl = photo.url; photo.width = 640; photo.height = 480;
    if (i > 0) photo.params = { ...photo.params, exposure: i === 2 ? -4 : 4, crop: { ...photo.params.crop, w: .5 } };
    photo.vrc = { author: name, players: [name], world: i === 0 ? 'Evening World' : 'Garden World', sources: ['vrcx'] };
    return photo;
  });
  const project = createComicProject(COMIC_TEMPLATES[0]);
  project.panels.p1.image = { photoId: photos[0].id, src: photos[0].url, naturalWidth: 640, naturalHeight: 480, scale: 2, offset: { x: 0, y: 0 }, rotation: 0, flipX: false };
  const bubble = createBubble('oval', { x: project.page.width / 2, y: project.page.height * .75 });
  project.texts = [bubble];
  await saveComicProject(project);
  const readProject = async () => { await flushComicSaves(); return loadComicProject(); };
  Object.assign(window, { __pickerTest: { readProject, t, page: project.page, textId: bubble.id } });
  createRoot(document.getElementById('root')!).render(<div style={{ height: '100vh', padding: 8, background: 'var(--app-bg)' }}>
    <ComicEditor photos={photos} />
  </div>);
}
main().catch(console.error);
