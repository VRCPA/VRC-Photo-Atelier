import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { loadBorderPreview, type BorderPhotoHandle } from '../../../borders/photoSource';
import { listBorderStyles } from '../../../borders/registry';
import { renderBorder } from '../../../borders/render';
import type {
  BorderDraft,
  BorderMetaValues,
  BorderStyleDef,
  BorderStyleId,
  BorderStyleState,
} from '../../../borders/types';
import { encodeImageBlob } from '../../../export/canvasEncode';
import { getLocale, useT } from '../../../i18n';
import type { PhotoItem } from '../../../types/editor';

const EMPTY_STYLE_STATE: BorderStyleState = { slots: {}, options: {} };

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export interface UseBorderRenderOptions {
  active: boolean;
  photo: PhotoItem | null;
  style: BorderStyleDef;
  styleState: BorderStyleState;
  meta: BorderMetaValues;
  draft: BorderDraft;
  targetLongEdge: number;
  previewRef: RefObject<HTMLCanvasElement | null>;
}

/** Coordinates preview photo loading, rAF-coalesced main canvas rendering, and debounced gallery thumbnails. */
export function useBorderRender({
  active,
  photo,
  style,
  styleState,
  meta,
  draft,
  targetLongEdge,
  previewRef,
}: UseBorderRenderOptions) {
  const t = useT();
  const locale = getLocale();
  const [handle, setHandle] = useState<BorderPhotoHandle | null>(null);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const [renderingCanvas, setRenderingCanvas] = useState(false);
  const [upgradingAi, setUpgradingAi] = useState(false);
  const [error, setError] = useState('');
  const [thumbs, setThumbs] = useState<Partial<Record<BorderStyleId, string>>>({});
  const [modelRevision, setModelRevision] = useState(0);

  const photoRef = useRef(photo);
  photoRef.current = photo;
  const paramRevisionsRef = useRef(new WeakMap<PhotoItem['params'], number>());
  const nextParamRevRef = useRef(0);
  const renderIdRef = useRef(0);
  const thumbGenRef = useRef(0);
  const liveThumbUrlsRef = useRef(new Map<BorderStyleId, string>());

  const clearThumbUrls = useCallback(() => {
    for (const u of liveThumbUrlsRef.current.values()) URL.revokeObjectURL(u);
    liveThumbUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    const onModelsChanged = () => setModelRevision(rev => rev + 1);
    window.addEventListener('vrcpa-models-changed', onModelsChanged);
    return () => {
      window.removeEventListener('vrcpa-models-changed', onModelsChanged);
      clearThumbUrls();
    };
  }, [clearThumbUrls]);

  // Stable visual load key: ignores metadata-only churn (vrc, metaStatus, width, height, rating, tags)
  const photoLoadKey = useMemo(() => {
    if (!photo) return '';
    if (photo.sidecarState === 'summary') {
      return `${photo.id}|${photo.url}|${photo.mtime ?? 0}|summary|m:${modelRevision}`;
    }
    let rev = paramRevisionsRef.current.get(photo.params);
    if (rev === undefined) {
      rev = ++nextParamRevRef.current;
      paramRevisionsRef.current.set(photo.params, rev);
    }
    return `${photo.id}|${photo.url}|${photo.mtime ?? 0}|rev:${rev}|m:${modelRevision}`;
  }, [photo, modelRevision]);

  // Load preview + thumb handle whenever visual source or Develop edits change
  useEffect(() => {
    const current = photoRef.current;
    if (!photoLoadKey || !current) {
      setHandle(null);
      setError('');
      setLoadingPhoto(false);
      setUpgradingAi(false);
      return;
    }
    if (!active) {
      setLoadingPhoto(false);
      setUpgradingAi(false);
      return;
    }

    const controller = new AbortController();
    setError('');
    setLoadingPhoto(true);
    setUpgradingAi(false);

    loadBorderPreview(current, controller.signal, {
      onUpgradeStart: () => {
        if (!controller.signal.aborted) setUpgradingAi(true);
      },
      onUpgrade: upgraded => {
        if (controller.signal.aborted) return;
        setUpgradingAi(false);
        if (upgraded) setHandle(upgraded);
      },
    })
      .then(next => {
        if (controller.signal.aborted) return;
        setLoadingPhoto(false);
        setHandle(prev => (prev === next ? prev : next));
      })
      .catch(err => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setHandle(null);
        setLoadingPhoto(false);
        setUpgradingAi(false);
        setError(t('border.photoError'));
      });

    return () => {
      controller.abort();
      setUpgradingAi(false);
    };
  }, [active, photoLoadKey, t]);

  const activeHandle = photo && handle && handle.photoId === photo.id ? handle : null;

  // Main preview rendering (rAF coalesced; discards stale frames; keeps previous frame until next completes)
  useEffect(() => {
    if (!active || !activeHandle) {
      renderIdRef.current++;
      if (!active) setRenderingCanvas(false);
      return;
    }
    const myId = ++renderIdRef.current;
    setRenderingCanvas(true);

    const rafId = requestAnimationFrame(() => {
      void (async () => {
        try {
          const result = await renderBorder({
            style,
            photo: activeHandle.preview,
            photoW: activeHandle.outputW,
            photoH: activeHandle.outputH,
            photoId: activeHandle.photoId,
            meta,
            state: styleState,
            ratio: draft.ratio,
            stamp: draft.stamp,
            longEdge: targetLongEdge,
            quality: 'preview',
          });
          if (myId !== renderIdRef.current || !previewRef.current) {
            result.canvas.width = 0;
            result.canvas.height = 0;
            return;
          }
          const dst = previewRef.current;
          dst.width = result.width;
          dst.height = result.height;
          const ctx = dst.getContext('2d');
          ctx?.drawImage(result.canvas, 0, 0);
          result.canvas.width = 0;
          result.canvas.height = 0;
          setError('');
        } catch {
          if (myId === renderIdRef.current) setError(t('border.photoError'));
        } finally {
          if (myId === renderIdRef.current) setRenderingCanvas(false);
        }
      })();
    });

    return () => {
      cancelAnimationFrame(rafId);
      renderIdRef.current++;
    };
  }, [active, activeHandle, style, meta, styleState, draft.ratio, draft.stamp, targetLongEdge, previewRef, t, locale]);

  // Style gallery thumbnails (250ms debounce; sequential render of all registered styles; revokes old URLs)
  useEffect(() => {
    if (!photo) {
      thumbGenRef.current++;
      clearThumbUrls();
      setThumbs({});
      return;
    }
    if (!active || !activeHandle) {
      thumbGenRef.current++;
      return;
    }

    const gen = ++thumbGenRef.current;
    const timer = setTimeout(() => {
      void (async () => {
        for (const s of listBorderStyles()) {
          if (gen !== thumbGenRef.current) return;
          try {
            const res = await renderBorder({
              style: s,
              photo: activeHandle.thumb,
              photoW: activeHandle.outputW,
              photoH: activeHandle.outputH,
              photoId: activeHandle.photoId,
              meta,
              state: draft.perStyle[s.id] ?? EMPTY_STYLE_STATE,
              ratio: 'auto',
              stamp: draft.stamp,
              longEdge: 240,
              quality: 'preview',
            });
            let blob: Blob;
            try {
              blob = await encodeImageBlob(res.canvas, 'png');
            } finally {
              res.canvas.width = 0;
              res.canvas.height = 0;
            }
            if (gen !== thumbGenRef.current) return;
            const url = URL.createObjectURL(blob);
            const prevUrl = liveThumbUrlsRef.current.get(s.id);
            liveThumbUrlsRef.current.set(s.id, url);
            setThumbs(prev => ({ ...prev, [s.id]: url }));
            if (prevUrl) URL.revokeObjectURL(prevUrl);
          } catch {
            // Skip failed style thumbnail without aborting remaining styles
          }
        }
      })();
    }, 250);

    return () => {
      clearTimeout(timer);
      thumbGenRef.current++;
    };
  }, [active, photo, activeHandle, meta, draft.perStyle, draft.stamp, clearThumbUrls, locale]);

  return { activeHandle, rendering: loadingPhoto || renderingCanvas || upgradingAi, error, thumbs };
}
