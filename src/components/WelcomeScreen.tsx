import React from 'react';
import { Aperture, FolderOpen, FolderPlus, Loader2, X } from 'lucide-react';

interface WelcomeScreenProps {
  recent: string[];
  busy: boolean;
  error: string | null;
  onChoose: () => void;
  onOpen: (dir: string) => void;
  onForget: (dir: string) => void;
}

/** 启动页：选择工作目录（照片与 .rps 保存文件都放在这里） */
export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({ recent, busy, error, onChoose, onOpen, onForget }) => (
  <div className="welcome-screen">
    <div className="welcome-card">
      <div className="welcome-brand">
        <div className="brand-logo welcome-logo">
          <Aperture size={26} />
        </div>
        <div>
          <h1>Rom Photo Studio</h1>
          <p>RPS · 选择一个工作目录开始</p>
        </div>
      </div>

      <p className="welcome-desc">
        工作目录中的照片会自动出现在图库里；导入的照片会复制到这个目录。
        按 <kbd>Ctrl</kbd>+<kbd>S</kbd> 保存后，照片旁会生成同名 <code>.rps</code> 文件，下次打开自动载入修改。
      </p>

      <button type="button" className="primary-btn welcome-main-btn" onClick={onChoose} disabled={busy}>
        {busy ? <Loader2 size={16} className="spin" /> : <FolderPlus size={16} />}
        <span>选择或新建工作目录…</span>
      </button>

      {error && <div className="welcome-error">{error}</div>}

      {recent.length > 0 && (
        <div className="welcome-recent">
          <div className="welcome-recent-title">最近使用</div>
          {recent.map((dir) => (
            <div key={dir} className="welcome-recent-item">
              <button type="button" className="welcome-recent-open" onClick={() => onOpen(dir)} disabled={busy} title={dir}>
                <FolderOpen size={14} />
                <span className="welcome-recent-name">{dir.split(/[\\/]/).filter(Boolean).pop()}</span>
                <span className="welcome-recent-path">{dir}</span>
              </button>
              <button type="button" className="mini-icon-btn" title="从列表中移除" onClick={() => onForget(dir)}>
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  </div>
);
