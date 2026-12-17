import { useState } from 'react';
import { Button, Checkbox, Dropdown, Modal } from '@heroui/react';
import { FileDown, FileUp, FolderOpen, Folder } from 'lucide-react';
import { getLocale, LOCALE_TAG, useT } from '../../i18n';
import type { ComicProject } from '../../comic/types';
import { Tip } from '../ui';
import { guideAnchor } from '../../guide/anchors';

export function ComicProjectMenu({ canExport, onOpen, onImport, onExport }: {
  canExport: boolean; onOpen: () => void; onImport: () => void; onExport: () => void;
}) {
  const t = useT();
  return <Dropdown>
    <Tip tip={t('comic.projects')}><Button {...guideAnchor('comic-project-menu')} size="sm" variant="ghost" aria-label={t('comic.projects')}>
      <Folder size={16} /><span className="comic-btn-label">{t('comic.projects')}</span>
    </Button></Tip>
    <Dropdown.Popover placement="bottom end">
      <Dropdown.Menu aria-label={t('comic.projects')} disabledKeys={canExport ? [] : ['export']}
        onAction={key => { if (key === 'open') onOpen(); else if (key === 'import') onImport(); else if (key === 'export') onExport(); }}>
        <Dropdown.Item id="open" textValue={t('comic.openProject')}><FolderOpen size={15} />{t('comic.openProject')}</Dropdown.Item>
        <Dropdown.Item id="import" textValue={t('comic.importProject')}><FileUp size={15} />{t('comic.importProject')}</Dropdown.Item>
        <Dropdown.Item id="export" textValue={t('comic.exportProject')}><FileDown size={15} />{t('comic.exportProject')}</Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown.Popover>
  </Dropdown>;
}

export function ComicProjectsDialog({ projects, currentId, onSelect, onClose }: {
  projects: ComicProject[] | null; currentId?: string; onSelect: (id: string) => void; onClose: () => void;
}) {
  const t = useT();
  const dates = new Intl.DateTimeFormat(LOCALE_TAG[getLocale()], { dateStyle: 'medium', timeStyle: 'short' });
  return <Modal.Backdrop variant="blur" isOpen={projects !== null} onOpenChange={open => { if (!open) onClose(); }}>
    <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal">
      <Modal.CloseTrigger /><Modal.Header><Modal.Heading>{t('comic.openProject')}</Modal.Heading></Modal.Header>
      <Modal.Body className="comic-project-list">
        {!projects?.length && <p>{t('comic.noProjects')}</p>}
        {projects?.map(project => <Button key={project.id} variant={project.id === currentId ? 'secondary' : 'ghost'}
          className="comic-project-row" onPress={() => onSelect(project.id)}>
          <Folder size={16} /><span>{project.name || t('comic.untitledProject')}</span>
          <time>{Math.abs(project.updatedAt) <= 8.64e15 ? dates.format(project.updatedAt) : ''}</time>
        </Button>)}
      </Modal.Body>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}

export function ComicProjectExportDialog({ open, onClose, onExport }: {
  open: boolean; onClose: () => void; onExport: (includeImages: boolean) => void;
}) {
  const t = useT();
  const [includeImages, setIncludeImages] = useState(true);
  return <Modal.Backdrop variant="blur" isOpen={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Modal.Container size="sm" scroll="inside"><Modal.Dialog className="vrcpa-modal comic-project-export-dialog">
      <Modal.CloseTrigger /><Modal.Header><Modal.Heading>{t('comic.exportProjectTitle')}</Modal.Heading></Modal.Header>
      <Modal.Body>
        <Checkbox className="vrcpa-checkbox" isSelected={includeImages} onChange={setIncludeImages}>
          <Checkbox.Content>
            <Checkbox.Control><Checkbox.Indicator /></Checkbox.Control>
            {t('comic.includeProjectImages')}
          </Checkbox.Content>
        </Checkbox>
        <p className="comic-export-size">{t(includeImages ? 'comic.projectImagesEmbedded' : 'comic.projectImagesReferenced')}</p>
      </Modal.Body>
      <Modal.Footer className="comic-dialog-actions">
        <Button variant="ghost" onPress={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" onPress={() => onExport(includeImages)}><FileDown size={16} />{t('comic.exportProjectTitle')}</Button>
      </Modal.Footer>
    </Modal.Dialog></Modal.Container>
  </Modal.Backdrop>;
}
