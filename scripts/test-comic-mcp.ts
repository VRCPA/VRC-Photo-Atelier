import { createAgent, type AgentContext } from '../src/mcp/agent';
import { getComicController } from '../src/mcp/comicBridge';
import { loadComicProject } from '../src/comic/storage';

interface Debug {
  params: AgentContext['params']; engine: AgentContext['engine']; photos: string[];
  setMode: AgentContext['setModuleMode']; selectPhoto: AgentContext['selectPhoto'];
  commit: AgentContext['commit']; autoTone: AgentContext['autoTone'];
}
declare global { interface Window { __vrcpa: Debug; __comicMcpAgent: ReturnType<typeof createAgent>; __comicMcpSaved: typeof loadComicProject } }
const failPhotoHistory = () => { throw new Error('Comic tools must not enter photo history'); };
window.__comicMcpAgent = createAgent((): AgentContext => {
  const debug = window.__vrcpa, snapshot = getComicController()!.snapshot(), photos = snapshot.photos;
  return {
    workspace: null, photos, currentPhoto: photos[0], hasPhoto: !!photos.length, params: debug.params,
    moduleMode: document.querySelector('.is-more') ? 'more' : document.querySelector('.is-develop') ? 'develop' : 'library',
    engine: debug.engine, loadedPhotoId: debug.engine ? debug.photos[0] : null, presets: [], tags: [], aiStatus: {},
    setModuleMode: debug.setMode, selectPhoto: debug.selectPhoto, commit: debug.commit,
    undo: failPhotoHistory, redo: failPhotoHistory, applyPreset: () => {}, autoTone: debug.autoTone,
    save: async () => 0, updateMeta: () => {}, createTag: () => null,
  };
}, () => {});
window.__comicMcpSaved = loadComicProject;
