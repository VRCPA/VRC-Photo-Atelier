/**
 * 「AI 可见范围」对话框：
 *  - 标记区域：在当前编辑效果上拖动框出手动遮挡区（工作列表始终存原图坐标，避免旋转下反复换算变大）
 *  - AI 看到的：实时预览 buildAiView 结果（手动框 + 自动检测 + 分级扣图原因）
 *  - 照片发送模式：自动 / 手动 / 不发送
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal } from '@heroui/react';
import { ScanEye, ShieldOff, Trash2, X } from 'lucide-react';
import type { AiPrivacyRect, CropSettings, PhotoAiPrivacy, PhotoAiPrivacyMode, PhotoItem } from '../types/editor';
import type { AiViewReport } from '../ai/aiPrivacy/types';
import { buildAiView, renderPhotoOutput } from '../ai/aiPrivacy/redact';
import { resolveAiPrivacyMode } from '../ai/aiPrivacy/pure';
import { useModels } from '../ai/optionalModels';
import { outputToSource, sourceToOutput } from '../engine/geometry';
import { useSettings } from '../settings/settings';
import { sameAiPrivacy, sanitizeAiPrivacy } from '../workspace/workspace';
import { ConfirmButton, Segmented, SettingRow } from './ui';
import { type DictKey, useT } from '../i18n';

export interface AiVisibilityModalProps {
  photo: PhotoItem | null;
  onClose: () => void;
  onSave: (next: PhotoAiPrivacy) => Promise<boolean>;
}

interface RenderedPhoto {
  image: ImageData;
  crop: CropSettings | null;
  srcW: number;
  srcH: number;
}

interface DragState {
  pointerId: number;
  x0: number;
  y0: number;
}

const MAX_RECTS = 32;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const round4 = (v: number) => Math.round(v * 10000) / 10000;

function pct(r: AiPrivacyRect): React.CSSProperties {
  return {
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.w * 100}%`,
    height: `${r.h * 100}%`,
  };
}

/** 原图归一化框 → 输出画面归一化外接矩形（裁到 0..1；完全落在外面时返回 null） */
function sourceRectToOutput(
  r: AiPrivacyRect,
  srcW: number,
  srcH: number,
  crop: CropSettings | null,
): AiPrivacyRect | null {
  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  if (crop) {
    const corners = [
      sourceToOutput({ x: r.x, y: r.y }, srcW, srcH, crop),
      sourceToOutput({ x: r.x + r.w, y: r.y }, srcW, srcH, crop),
      sourceToOutput({ x: r.x, y: r.y + r.h }, srcW, srcH, crop),
      sourceToOutput({ x: r.x + r.w, y: r.y + r.h }, srcW, srcH, crop),
    ];
    x1 = Math.min(...corners.map((c) => c.x));
    y1 = Math.min(...corners.map((c) => c.y));
    x2 = Math.max(...corners.map((c) => c.x));
    y2 = Math.max(...corners.map((c) => c.y));
  } else {
    x1 = r.x;
    y1 = r.y;
    x2 = r.x + r.w;
    y2 = r.y + r.h;
  }
  const cx1 = clamp01(x1);
  const cy1 = clamp01(y1);
  const cx2 = clamp01(x2);
  const cy2 = clamp01(y2);
  if (cx2 <= cx1 || cy2 <= cy1) return null;
  return { x: cx1, y: cy1, w: cx2 - cx1, h: cy2 - cy1 };
}

/** 新画出的输出画面框 → 原图归一化外接矩形（只在画完那一刻换算一次） */
function outputRectToSource(
  r: AiPrivacyRect,
  srcW: number,
  srcH: number,
  crop: CropSettings | null,
): AiPrivacyRect | null {
  let x1: number;
  let y1: number;
  let x2: number;
  let y2: number;
  if (crop) {
    const corners = [
      outputToSource({ x: r.x, y: r.y }, srcW, srcH, crop),
      outputToSource({ x: r.x + r.w, y: r.y }, srcW, srcH, crop),
      outputToSource({ x: r.x, y: r.y + r.h }, srcW, srcH, crop),
      outputToSource({ x: r.x + r.w, y: r.y + r.h }, srcW, srcH, crop),
    ];
    x1 = Math.min(...corners.map((c) => c.x));
    y1 = Math.min(...corners.map((c) => c.y));
    x2 = Math.max(...corners.map((c) => c.x));
    y2 = Math.max(...corners.map((c) => c.y));
  } else {
    x1 = r.x;
    y1 = r.y;
    x2 = r.x + r.w;
    y2 = r.y + r.h;
  }
  const cx1 = clamp01(x1);
  const cy1 = clamp01(y1);
  const cx2 = clamp01(x2);
  const cy2 = clamp01(y2);
  const w = cx2 - cx1;
  const h = cy2 - cy1;
  if (w < 0.005 || h < 0.005) return null;
  const rx = round4(cx1);
  const ry = round4(cy1);
  const rw = Math.min(round4(1 - rx), round4(w));
  const rh = Math.min(round4(1 - ry), round4(h));
  return { x: rx, y: ry, w: rw, h: rh };
}

async function imageDataToUrl(img: ImageData): Promise<string> {
  const cv = document.createElement('canvas');
  cv.width = img.width;
  cv.height = img.height;
  try {
    const ctx = cv.getContext('2d');
    if (!ctx) throw new Error('Cannot allocate canvas');
    ctx.putImageData(img, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      cv.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'),
    );
    return URL.createObjectURL(blob);
  } finally {
    cv.width = cv.height = 1;
  }
}

export const AiVisibilityModal: React.FC<AiVisibilityModalProps> = ({ photo, onClose, onSave }) => {
  const t = useT();
  const open = !!photo;
  const privacy = useSettings().mcp.privacy;
  const modelReady = useModels().some((model) => model.id === 'aicheck' && model.installed);

  const [view, setView] = useState<'mark' | 'preview'>('mark');
  const [rects, setRects] = useState<AiPrivacyRect[]>([]);
  const [modeOverride, setModeOverride] = useState<PhotoAiPrivacyMode>();
  const [initial, setInitial] = useState<PhotoAiPrivacy | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const draftPrivacy = useMemo<PhotoAiPrivacy>(() => ({
    rects,
    block: modeOverride === 'blocked',
    mode: modeOverride === 'blocked' ? undefined : modeOverride,
  }), [rects, modeOverride]);
  const mode = resolveAiPrivacyMode(privacy, draftPrivacy);

  const [rendered, setRendered] = useState<RenderedPhoto | null>(null);
  const [markUrl, setMarkUrl] = useState<string | null>(null);
  const markUrlRef = useRef<string | null>(null);

  const [draft, setDraft] = useState<AiPrivacyRect | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  const [report, setReport] = useState<AiViewReport | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewUrlRef = useRef<string | null>(null);
  const previewSeqRef = useRef(0);
  const prevViewRef = useRef<'mark' | 'preview'>('mark');

  const revokeMarkUrl = useCallback(() => {
    if (markUrlRef.current) {
      URL.revokeObjectURL(markUrlRef.current);
      markUrlRef.current = null;
    }
    setMarkUrl(null);
  }, []);

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
  }, []);

  const [renderError, setRenderError] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // 打开对话框或切换照片时：初始化草稿状态并渲染一次当前编辑效果（1280px）
  useEffect(() => {
    previewSeqRef.current++;
    dragRef.current = null;
    setDraft(null);
    setView('mark');
    prevViewRef.current = 'mark';
    setReport(null);
    setPreviewLoading(false);
    setSaving(false);
    setRenderError(false);
    setPreviewError(false);
    setConfirmDiscard(false);
    revokePreviewUrl();
    revokeMarkUrl();
    setRendered(null);

    if (!photo) {
      setRects([]);
      setModeOverride(undefined);
      setInitial(undefined);
      return;
    }

    const base = sanitizeAiPrivacy(photo.aiPrivacy);
    setInitial(base);
    setRects(base ? base.rects.map((r) => ({ ...r })) : []);
    setModeOverride(base?.block ? 'blocked' : base?.mode);

    let cancelled = false;
    (async () => {
      try {
        const res = await renderPhotoOutput(photo, 1280);
        if (cancelled) return;
        const url = await imageDataToUrl(res.image);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        markUrlRef.current = url;
        setMarkUrl(url);
        setRendered({
          image: res.image,
          crop: res.crop,
          srcW: photo.width > 0 ? photo.width : res.image.width,
          srcH: photo.height > 0 ? photo.height : res.image.height,
        });
      } catch (err) {
        if (!cancelled) {
          console.warn('[AiVisibilityModal] render failed:', err);
          setRenderError(true);
        }
      }
    })();

    return () => {
      cancelled = true;
      revokeMarkUrl();
      revokePreviewUrl();
    };
    // 仅在打开目标照片变化或手动重试时重渲染，避免照片元信息更新触发重复渲染
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo?.id, retryTick]);

  // 拖动中按 Esc 仅取消当前绘制框，不关闭对话框
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current) {
        e.preventDefault();
        e.stopPropagation();
        const pid = dragRef.current.pointerId;
        dragRef.current = null;
        setDraft(null);
        try {
          canvasRef.current?.releasePointerCapture(pid);
        } catch {
          /* ignore */
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  // 「AI 看到的」标签预览计算（切入时立即计算；标签内修改时防抖 300ms）
  useEffect(() => {
    const justEntered = prevViewRef.current !== 'preview' && view === 'preview';
    prevViewRef.current = view;

    if (!open || view !== 'preview' || !rendered) {
      previewSeqRef.current++;
      setPreviewLoading(false);
      return;
    }

    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    setPreviewError(false);
    setReport(null);
    const delay = justEntered ? 0 : 300;
    const timer = window.setTimeout(async () => {
      try {
        const rep = await buildAiView({
          image: rendered.image,
          photo: {
            width: rendered.srcW,
            height: rendered.srcH,
            aiPrivacy: draftPrivacy,
          },
          crop: rendered.crop,
        });
        if (seq !== previewSeqRef.current) return;
        if (rep.image) {
          const url = await imageDataToUrl(rep.image);
          if (seq !== previewSeqRef.current) {
            URL.revokeObjectURL(url);
            return;
          }
          if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
          previewUrlRef.current = url;
          setPreviewUrl(url);
        } else {
          revokePreviewUrl();
        }
        setReport(rep);
        setPreviewLoading(false);
      } catch {
        if (seq !== previewSeqRef.current) return;
        revokePreviewUrl();
        setPreviewError(true);
        setPreviewLoading(false);
      }
    }, delay);

    return () => {
      window.clearTimeout(timer);
      previewSeqRef.current++;
    };
  }, [open, view, rendered, draftPrivacy, privacy.auto, privacy.strictness, modelReady, revokePreviewUrl, retryTick]);

  // 卸载兜底清理 object URL
  useEffect(() => () => {
    revokeMarkUrl();
    revokePreviewUrl();
  }, [revokeMarkUrl, revokePreviewUrl]);

  const shown = useMemo(() => {
    if (!rendered) return [] as Array<{ index: number; rect: AiPrivacyRect }>;
    const list: Array<{ index: number; rect: AiPrivacyRect }> = [];
    for (let i = 0; i < rects.length; i++) {
      const mapped = sourceRectToOutput(rects[i], rendered.srcW, rendered.srcH, rendered.crop);
      if (mapped) list.push({ index: i, rect: mapped });
    }
    return list;
  }, [rects, rendered]);

  const pointerUv = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = canvasRef.current;
    if (!el) return null;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    return {
      u: clamp01((e.clientX - box.left) / box.width),
      v: clamp01((e.clientY - box.top) / box.height),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !rendered || rects.length >= MAX_RECTS) return;
    const pt = pointerUv(e);
    if (!pt) return;
    dragRef.current = { pointerId: e.pointerId, x0: pt.u, y0: pt.v };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    setDraft({ x: pt.u, y: pt.v, w: 0, h: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const pt = pointerUv(e);
    if (!pt) return;
    setDraft({
      x: Math.min(d.x0, pt.u),
      y: Math.min(d.y0, pt.v),
      w: Math.abs(pt.u - d.x0),
      h: Math.abs(pt.v - d.y0),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const pt = pointerUv(e);
    setDraft(null);
    if (!pt || !rendered) return;
    const outRect: AiPrivacyRect = {
      x: Math.min(d.x0, pt.u),
      y: Math.min(d.y0, pt.v),
      w: Math.abs(pt.u - d.x0),
      h: Math.abs(pt.v - d.y0),
    };
    if (outRect.w < 0.01 || outRect.h < 0.01) return;
    const srcRect = outputRectToSource(outRect, rendered.srcW, rendered.srcH, rendered.crop);
    if (!srcRect) return;
    setRects((prev) => (prev.length >= MAX_RECTS ? prev : [...prev, srcRect]));
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDraft(null);
  };

  const removeRect = (index: number) => {
    setRects((prev) => prev.filter((_, i) => i !== index));
  };

  const clearAll = () => {
    setRects([]);
  };

  const dirty = !sameAiPrivacy(initial, draftPrivacy);
  useEffect(() => {
    if (!dirty) setConfirmDiscard(false);
  }, [dirty]);

  const requestClose = () => {
    if (saving) return;
    if (dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    onClose();
  };

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      const ok = await onSave(draftPrivacy);
      if (ok) {
        setConfirmDiscard(false);
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const img = rendered?.image ?? null;

  return (
    <Modal.Backdrop
      variant="blur"
      isOpen={open}
      isDismissable={!saving}
      isKeyboardDismissDisabled={saving}
      onOpenChange={(v) => !v && requestClose()}
    >
      <Modal.Container size="lg" scroll="inside">
        <Modal.Dialog className="vrcpa-modal aiv-modal">
          <Modal.CloseTrigger isDisabled={saving} />
          <Modal.Header>
            <Modal.Icon className="modal-icon">
              <ScanEye size={18} />
            </Modal.Icon>
            <Modal.Heading>{t('aiv.title')}</Modal.Heading>
            <span className="aiv-photo-name" title={photo?.relPath ?? photo?.name ?? ''}>
              {photo?.name ?? ''}
            </span>
          </Modal.Header>
          <Modal.Body className="aiv-body">
            <Segmented<'mark' | 'preview'>
              ariaLabel={t('aiv.title')}
              value={view}
              onChange={setView}
              options={[
                { id: 'mark', label: t('aiv.tabMark') },
                { id: 'preview', label: t('aiv.tabPreview') },
              ]}
              fullWidth={false}
              className="aiv-tabs"
            />
            <div className="aiv-stage">
              {view === 'mark' ? (
                img && markUrl ? (
                  <div
                    className="aiv-canvas"
                    style={{ aspectRatio: `${img.width} / ${img.height}` }}
                    ref={canvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerCancel}
                  >
                    <img src={markUrl} alt="" draggable={false} />
                    {shown.map((item) => (
                      <div key={item.index} className="aiv-box" style={pct(item.rect)}>
                        <button
                          type="button"
                          className="aiv-box-remove"
                          aria-label={t('aiv.removeBox')}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={() => removeRect(item.index)}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {draft && <div className="aiv-box is-draft" style={pct(draft)} />}
                  </div>
                ) : renderError ? (
                  <div className="aiv-withheld" role="alert">
                    <ShieldOff size={22} />
                    <p>{t('aiv.loadFailed')}</p>
                    <Button size="sm" variant="secondary" onPress={() => setRetryTick((n) => n + 1)}>
                      {t('common.retry')}
                    </Button>
                  </div>
                ) : (
                  <div className="aiv-loading">{t('aiv.loading')}</div>
                )
              ) : renderError || previewError ? (
                <div className="aiv-withheld" role="alert">
                  <ShieldOff size={22} />
                  <p>{t('aiv.loadFailed')}</p>
                  <Button size="sm" variant="secondary" onPress={() => setRetryTick((n) => n + 1)}>
                    {t('common.retry')}
                  </Button>
                </div>
              ) : previewLoading || !img || !report ? (
                <div className="aiv-loading">{t('aiv.loading')}</div>
              ) : report.withheld ? (
                <div className="aiv-withheld">
                  <ShieldOff size={22} />
                  <p>{t(`aiv.withheld.${report.withheld}` as DictKey)}</p>
                </div>
              ) : previewUrl ? (
                <img className="aiv-preview" src={previewUrl} alt="" />
              ) : (
                <div className="aiv-loading">{t('aiv.loading')}</div>
              )}
            </div>
            <p className="form-hint aiv-hint">
              {view === 'mark'
                ? t('aiv.drawHint')
                : !previewLoading && report && !report.withheld
                  ? t('aiv.regions', { manual: report.manualRegions, auto: report.autoRegions })
                  : ''}
            </p>
            <div className="settings-group aiv-options">
              <SettingRow
                label={t(`aiv.${mode}Title`)}
                description={mode === 'auto'
                  ? t(modelReady ? 'aiv.autoDesc' : 'aiv.withheld.model_missing', { level: t(`aip.${privacy.strictness}`) })
                  : t(`aiv.${mode}Desc`)}
              >
                <Segmented<PhotoAiPrivacyMode>
                  ariaLabel={t('aiv.mode')}
                  value={mode}
                  onChange={setModeOverride}
                  options={[
                    { id: 'auto', label: t('aiv.auto') },
                    { id: 'manual', label: t('aip.manual') },
                    { id: 'blocked', label: t('aiv.blocked') },
                  ]}
                  fullWidth={false}
                  className="aiv-mode"
                />
              </SettingRow>
            </div>
          </Modal.Body>
          <Modal.Footer className="aiv-footer">
            {confirmDiscard ? (
              <>
                <span className="aiv-discard-prompt" role="alert">{t('common.unsavedDiscard')}</span>
                <div className="footer-right">
                  <Button variant="secondary" size="sm" onPress={() => setConfirmDiscard(false)}>
                    {t('common.keepEditing')}
                  </Button>
                  <Button variant="danger" size="sm" onPress={() => { setConfirmDiscard(false); onClose(); }}>
                    {t('common.discard')}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <ConfirmButton
                  variant="ghost"
                  size="sm"
                  className="danger-hover"
                  confirmLabel={t('common.confirmAgain')}
                  isDisabled={!rects.length || saving}
                  onConfirm={clearAll}
                >
                  <Trash2 size={13} /> {t('aiv.clear')}
                </ConfirmButton>
                <div className="footer-right">
                  <Button variant="secondary" isDisabled={saving} onPress={requestClose}>
                    {t('common.cancel')}
                  </Button>
                  <Button variant="primary" isDisabled={!dirty || saving} onPress={save}>
                    {t('common.save')}
                  </Button>
                </div>
              </>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
};
