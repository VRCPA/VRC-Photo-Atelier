import { Columns2, FolderArchive, Frame, IdCard, LayoutGrid, MessageSquare } from 'lucide-react';
import type { GuideCategoryDef } from '../types';

const comicGalleryFallback = { target: 'comic-template-start', hintKey: 'guide.comicChooseTemplate' } as const;

export const guideMore: GuideCategoryDef = {
  id: 'more',
  icon: LayoutGrid,
  topics: [
    {
      // 依据：MoreFeaturesView.tsx、ComicToolbar.tsx、ComicEditor.tsx、ComicInspector.tsx
      id: 'more-comic-layout',
      icon: Columns2,
      steps: [
        { id: 'nav', target: 'more-tab-comic', prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'template', target: 'comic-template', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'stage', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'layout', target: 'comic-layout-mode', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'inspector', target: 'comic-inspector', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
    },
    {
      // 依据：ComicCanvas.tsx、ComicInspector.tsx、ComicToolbar.tsx
      id: 'more-comic-content',
      icon: MessageSquare,
      steps: [
        { id: 'photo', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'edit', target: 'comic-inspector', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'bubble', target: 'comic-bubble', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'sfx', target: 'comic-sfx', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'text', target: 'comic-stage', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
    },
    {
      // 依据：ComicEditor.tsx、ComicToolbar.tsx、ComicProjectMenu.tsx、src/comic/storage.ts
      id: 'more-comic-project',
      icon: FolderArchive,
      steps: [
        { id: 'history', target: 'comic-history-tab', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'project', target: 'comic-project-menu', prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'new', target: 'comic-new', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
        { id: 'export', target: 'comic-export', fallback: comicGalleryFallback, prepare: [{ type: 'more', feature: 'comic' }] },
      ],
    },
    {
      // 依据：PersonalCardPanel.tsx、src/cards/personalCard.ts、card.*
      id: 'more-card',
      icon: IdCard,
      steps: [
        { id: 'nav', target: 'more-tab-card', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'template', target: 'card-template', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'images', target: 'card-images', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'fields', target: 'card-fields', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'preview', target: 'card-preview', prepare: [{ type: 'more', feature: 'card' }] },
        { id: 'export', target: 'card-export', prepare: [{ type: 'more', feature: 'card' }] },
      ],
    },
    {
      // 依据：BorderPanel.tsx、BorderStyleGallery.tsx、BorderInspector.tsx、BorderExportDialog.tsx
      id: 'more-border',
      icon: Frame,
      steps: [
        { id: 'nav', target: 'more-tab-border', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'gallery', target: 'border-gallery', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'photo', target: 'border-inspector-photo', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'text', target: 'border-inspector-text', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'autofill', target: 'border-autofill', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'stamp', target: 'border-stamp', prepare: [{ type: 'more', feature: 'border' }] },
        { id: 'export', target: 'border-export', prepare: [{ type: 'more', feature: 'border' }] },
      ],
    },
  ],
};
