import React, { useEffect, useId, useRef, useState } from 'react';
import { Download, FileJson, Sparkles, X } from 'lucide-react';
import { PhotoItem } from '../types/editor';
import { ProSlider } from './ProSlider';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  currentPhoto: PhotoItem;
  allPhotos: PhotoItem[];
  onExportCurrentImage: (options: {
    format: 'image/jpeg' | 'image/png' | 'image/webp';
    quality: number;
    scale: number;
    watermark: string;
    watermarkPos: 'bottom-right' | 'bottom-center' | 'bottom-left' | 'none';
  }) => void;
  onExportPresetJson: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  currentPhoto,
  allPhotos,
  onExportCurrentImage,
  onExportPresetJson,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const [format, setFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/jpeg');
  const [quality, setQuality] = useState(95);
  const [scale, setScale] = useState(1);
  const [watermark, setWatermark] = useState('Rom Photo Studio');
  const [watermarkPos, setWatermarkPos] = useState<
    'bottom-right' | 'bottom-center' | 'bottom-left' | 'none'
  >('none');

  // Open/close via native showModal() + mandatory light-dismiss fallback per modern-web-guidance `light-dismiss-a-dialog`
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => onClose();
    dialog.addEventListener('close', handleClose);

    // Fallback for browsers without closedby support
    const handleClick = (event: MouseEvent) => {
      if (!('closedBy' in HTMLDialogElement.prototype)) {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const isDialogContent =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (isDialogContent) return;
        dialog.close();
      }
    };
    dialog.addEventListener('click', handleClick);

    return () => {
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('click', handleClick);
    };
  }, [onClose]);

  const outW = Math.round(currentPhoto.width * currentPhoto.params.crop.w * scale);
  const outH = Math.round(currentPhoto.height * currentPhoto.params.crop.h * scale);

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as any)}
      aria-labelledby={titleId}
      className="pro-modal-dialog"
    >
      <div className="pro-modal-content">
        <div className="pro-modal-header">
          <div className="pro-modal-title-group">
            <Sparkles size={18} className="accent-icon" />
            <h2 id={titleId}>导出无损精修图像与调色配方</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭导出窗口"
          >
            <X size={18} />
          </button>
        </div>

        <div className="pro-modal-body">
          <div className="export-summary-banner">
            <div>
              <strong>当前文件：</strong> {currentPhoto.name}
            </div>
            <div>
              <strong>输出分辨率：</strong> {outW} × {outH} px · WebGL2 32-bit 色彩管线直出
            </div>
            <div>
              <strong>图库总计：</strong> {allPhotos.length} 张底片 (已选旗标:{' '}
              {allPhotos.filter((p) => p.flag === 'picked').length} 张)
            </div>
          </div>

          <div className="export-form-grid">
            <div className="export-field">
              <label htmlFor="export-format">图像格式 (Format)</label>
              <select
                id="export-format"
                value={format}
                onChange={(e) => setFormat(e.target.value as any)}
                className="pro-select"
              >
                <option value="image/jpeg">JPEG (专业摄影标准 · sRGB)</option>
                <option value="image/png">PNG (16/8-bit 无损未压缩)</option>
                <option value="image/webp">WebP (高画质超小体积)</option>
              </select>
            </div>

            <div className="export-field">
              <label htmlFor="export-scale">输出尺寸缩放 (Dimension Scale)</label>
              <select
                id="export-scale"
                value={scale}
                onChange={(e) => setScale(parseFloat(e.target.value))}
                className="pro-select"
              >
                <option value={1}>100% 原始无损尺寸 ({outW}×{outH})</option>
                <option value={0.75}>75% 高清分享尺寸</option>
                <option value={0.5}>50% 社交媒体快速预览</option>
              </select>
            </div>
          </div>

          {format !== 'image/png' && (
            <div style={{ marginTop: '0.75rem' }}>
              <ProSlider
                label="编码画质 (Quality)"
                value={quality}
                min={50}
                max={100}
                defaultValue={95}
                unit="%"
                onChange={setQuality}
              />
            </div>
          )}

          <div className="export-form-grid" style={{ marginTop: '0.75rem' }}>
            <div className="export-field">
              <label htmlFor="watermark-pos">摄影师署名水印位置</label>
              <select
                id="watermark-pos"
                value={watermarkPos}
                onChange={(e) => setWatermarkPos(e.target.value as any)}
                className="pro-select"
              >
                <option value="none">不添加水印</option>
                <option value="bottom-right">右下角署名水印</option>
                <option value="bottom-center">底部居中电影字幕感水印</option>
                <option value="bottom-left">左下角纪实署名</option>
              </select>
            </div>

            <div className="export-field">
              <label htmlFor="watermark-text">水印文字内容</label>
              <input
                id="watermark-text"
                type="text"
                className="pro-text-input"
                value={watermark}
                disabled={watermarkPos === 'none'}
                onChange={(e) => setWatermark(e.target.value)}
                placeholder="输入摄影师署名或工作室名称..."
              />
            </div>
          </div>
        </div>

        <div className="pro-modal-footer">
          <button
            type="button"
            className="secondary-btn"
            onClick={onExportPresetJson}
          >
            <FileJson size={15} />
            导出当前调色参数 (.json 预设)
          </button>

          <div className="footer-right-btns">
            <button
              type="button"
              className="secondary-btn"
              onClick={() => dialogRef.current?.close()}
            >
              取消
            </button>
            <button
              type="button"
              className="primary-btn"
              onClick={() => {
                onExportCurrentImage({
                  format,
                  quality: quality / 100,
                  scale,
                  watermark,
                  watermarkPos,
                });
                dialogRef.current?.close();
              }}
            >
              <Download size={15} />
              立即导出高画质大图
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
};
