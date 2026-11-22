/**
 * VRChat 照片目录确认框（HeroUI Modal）
 * 把 VRChat 的相册目录设为工作目录前提醒：照片可能被误删、损坏，且无法恢复。
 */
import React from 'react';
import { Button, Modal } from '@heroui/react';
import { TriangleAlert } from 'lucide-react';
import { useT } from '../i18n';

export interface VrcWorkspaceAsk {
  /** 用户选择的目录 */
  dir: string;
  /** 命中的 VRChat 照片目录 */
  vrcDir: string;
}

interface VrcWorkspaceDialogProps {
  ask: VrcWorkspaceAsk | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 关闭（遮罩 / Esc / 取消）都视为“不打开”，确认按钮才继续 */
export const VrcWorkspaceDialog: React.FC<VrcWorkspaceDialogProps> = ({ ask, onConfirm, onCancel }) => {
  const t = useT();
  return (
    <Modal.Backdrop variant="blur" isOpen={!!ask} onOpenChange={(isOpen) => { if (!isOpen) onCancel(); }}>
      <Modal.Container size="sm" scroll="inside">
        <Modal.Dialog className="vrcpa-modal vrc-ws-dialog" role="alertdialog">
          <Modal.Header className="vrc-ws-header">
            <Modal.Icon className="modal-icon vrc-ws-icon">
              <TriangleAlert size={18} />
            </Modal.Icon>
            <div>
              <Modal.Heading>{t('vrcWs.title')}</Modal.Heading>
              <p className="vrc-ws-path">{t('vrcWs.path', { path: ask?.vrcDir ?? ask?.dir ?? '' })}</p>
            </div>
          </Modal.Header>
          <Modal.Body className="vrc-ws-body">
            <p>{t('vrcWs.desc')}</p>
            <p className="vrc-ws-hint">{t('vrcWs.hint')}</p>
          </Modal.Body>
          <Modal.Footer>
            <Button slot="close" variant="ghost">{t('common.cancel')}</Button>
            <Button variant="danger" onPress={onConfirm}>{t('vrcWs.confirm')}</Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
