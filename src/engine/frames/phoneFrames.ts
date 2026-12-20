/**
 * Translucent Smartphone Camera & Mobile Video Interface procedural frames.
 * Orientation-aware (adapts naturally between landscape right-rail and portrait bottom-dock),
 * with interactive movable focus box, adjustable glass tint, and customizable/metadata HUD labels.
 */
import type { FrameRenderer } from './primitives';
import {
  MONO_FONT,
  UI_FONT,
  drawAudioBars,
  drawGlassBadge,
  drawGlassPanel,
  drawGlassPill,
  drawGlassText,
  drawRecPill,
  drawThirdsGrid,
  hexToRgba,
} from './primitives';
import {
  resolveFocusPosition,
  resolveFrameField,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
} from './config';

const PHONE_PRO_FOCUS = {
  defaultX: 0.56,
  defaultY: 0.35,
  portraitX: 0.64,
  portraitY: 0.38,
  minX: 0.14,
  maxX: 0.78,
  minY: 0.18,
  maxY: 0.82,
};
const PHONE_PRO_GLASS = { defaultOpacity: 30, labelKey: 'layers.frameGlassOpacity' as const };

const PHONE_VIDEO_FOCUS = {
  defaultX: 0.5,
  defaultY: 0.5,
  defaultVisible: false,
  minX: 0.14,
  maxX: 0.78,
  minY: 0.18,
  maxY: 0.82,
};
const PHONE_VIDEO_GLASS = { defaultOpacity: 30, labelKey: 'layers.frameGlassOpacity' as const };

function hudAlpha(pct: number, max = 0.86): number {
  return (Math.max(0, Math.min(100, pct)) / 100) * max;
}

/** Concentric translucent glass shutter (photo disc or video red squircle). */
function drawGlassShutter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: string,
  lineWidth: number,
  mode: 'photo' | 'video',
  accent: string,
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.beginPath();
  ctx.arc(cx, cy, radius * 1.08, 0, Math.PI * 2);
  ctx.fill();

  const ringGrad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
  ringGrad.addColorStop(0, hexToRgba(ink, 0.95));
  ringGrad.addColorStop(0.5, hexToRgba(ink, 0.55));
  ringGrad.addColorStop(1, hexToRgba(ink, 0.86));
  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = Math.max(1.4, radius * 0.11, lineWidth * 1.3);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  if (mode === 'photo') {
    const innerR = radius * 0.78;
    const discGrad = ctx.createLinearGradient(cx - innerR, cy - innerR, cx + innerR, cy + innerR);
    discGrad.addColorStop(0, hexToRgba(ink, 0.78));
    discGrad.addColorStop(0.55, hexToRgba(ink, 0.48));
    discGrad.addColorStop(1, hexToRgba(ink, 0.66));
    ctx.fillStyle = discGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba(ink, 0.72);
    ctx.lineWidth = Math.max(0.8, lineWidth * 0.75);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba('#ffffff', 0.55);
    ctx.lineWidth = Math.max(0.8, innerR * 0.08);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, innerR * 0.74, -Math.PI * 0.78, -Math.PI * 0.28);
    ctx.stroke();
  } else {
    const core = radius * 0.82;
    const r = core * 0.28;
    const x = cx - core / 2;
    const y = cy - core / 2;
    const coreGrad = ctx.createLinearGradient(x, y, x + core, y + core);
    coreGrad.addColorStop(0, hexToRgba(accent, 0.94));
    coreGrad.addColorStop(1, hexToRgba(accent, 0.72));
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.roundRect(x, y, core, core, r);
    ctx.fill();
    ctx.strokeStyle = hexToRgba('#ffffff', 0.45);
    ctx.lineWidth = Math.max(0.8, lineWidth * 0.75);
    ctx.stroke();
  }
  ctx.restore();
}

/** Frosted glass circular accessory button (flip camera / pause / still capture). */
function drawGlassCircleIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  ink: string,
  lineWidth: number,
  icon: 'flip' | 'pause' | 'still',
  glassA: number,
): void {
  drawGlassPanel(ctx, cx - radius, cy - radius, radius * 2, radius * 2, radius, {
    tint: '#0f131a',
    alpha: glassA,
    rimColor: ink,
    rimAlpha: 0.45,
    sheen: 0.16,
    borderWidth: lineWidth * 0.85,
  });

  ctx.save();
  ctx.strokeStyle = hexToRgba(ink, 0.88);
  ctx.fillStyle = hexToRgba(ink, 0.86);
  ctx.lineWidth = Math.max(1, lineWidth * 1.0);
  ctx.lineCap = 'round';
  if (icon === 'flip') {
    const r = radius * 0.42;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI * 0.85, -Math.PI * 0.12);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI * 0.15, Math.PI * 0.88);
    ctx.stroke();
  } else if (icon === 'pause') {
    const bw = radius * 0.2;
    const bh = radius * 0.76;
    const gap = radius * 0.18;
    ctx.beginPath();
    ctx.roundRect(cx - gap - bw, cy - bh / 2, bw, bh, bw * 0.4);
    ctx.roundRect(cx + gap, cy - bh / 2, bw, bh, bw * 0.4);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.48, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Movable smartphone AF lock box with sun-exposure slider (hollow interior keeps center clear). */
function drawFocusExposureBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  accent: string,
  lineWidth: number,
): void {
  const half = size / 2;
  ctx.save();
  ctx.strokeStyle = hexToRgba(accent, 0.88);
  ctx.lineWidth = Math.max(0.9, lineWidth * 0.95);
  ctx.beginPath();
  ctx.roundRect(cx - half, cy - half, size, size, size * 0.08);
  ctx.stroke();

  const tick = size * 0.14;
  ctx.beginPath();
  ctx.moveTo(cx, cy - half); ctx.lineTo(cx, cy - half + tick);
  ctx.moveTo(cx, cy + half); ctx.lineTo(cx, cy + half - tick);
  ctx.moveTo(cx - half, cy); ctx.lineTo(cx - half + tick, cy);
  ctx.moveTo(cx + half, cy); ctx.lineTo(cx + half - tick, cy);
  ctx.stroke();

  const sx = cx + half + size * 0.24;
  ctx.strokeStyle = hexToRgba(accent, 0.45);
  ctx.lineWidth = Math.max(0.7, lineWidth * 0.7);
  ctx.beginPath();
  ctx.moveTo(sx, cy - half * 0.85);
  ctx.lineTo(sx, cy + half * 0.85);
  ctx.stroke();

  ctx.fillStyle = hexToRgba(accent, 0.94);
  ctx.beginPath();
  ctx.arc(sx, cy - half * 0.18, size * 0.085, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawRectBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  arm: number,
  radius: number,
  lineWidth: number,
  color: string,
  alpha: number,
): void {
  ctx.save();
  ctx.strokeStyle = hexToRgba(color, alpha);
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [cx, cy, sx, sy] of [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * arm);
    ctx.lineTo(cx, cy + sy * radius);
    ctx.quadraticCurveTo(cx, cy, cx + sx * radius, cy);
    ctx.lineTo(cx + sx * arm, cy);
    ctx.stroke();
  }
  ctx.restore();
}

// ============================================================================
// Pro Phone Camera (手机专业相机)
// ============================================================================
export const drawPhoneProFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(PHONE_PRO_GLASS, layer), 0.84);
  const showGrid = resolveFrameToggle(layer, 'grid', true);
  const showZoomBar = resolveFrameToggle(layer, 'zoomBar', true);
  const inset = S * 0.024;
  const outerR = S * 0.04;

  const badgeLeft = resolveFrameField(layer, 'badgeLeft', 'RAW', true);
  const badgeMid = resolveFrameField(layer, 'badgeMid', 'HDR', true);
  const badgeRight = resolveFrameField(layer, 'badgeRight', '48MP', true);
  const mode = resolveFrameField(layer, 'mode', 'PHOTO', true);
  const caption = resolveFrameField(layer, 'caption', '', false);
  const focus = resolveFocusPosition(PHONE_PRO_FOCUS, layer, isPortrait);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(inset * 0.5, inset * 0.5, W - inset, H - inset, outerR);
  const rimGrad = ctx.createLinearGradient(0, 0, W, H);
  rimGrad.addColorStop(0, hexToRgba(ink, 0.42));
  rimGrad.addColorStop(0.5, hexToRgba(ink, 0.14));
  rimGrad.addColorStop(1, hexToRgba(ink, 0.34));
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = hairline * 1.05;
  ctx.stroke();
  ctx.restore();

  if (isPortrait) {
    const topH = S * 0.095;
    const dockH = Math.min(H * 0.21, S * 0.28);
    const vfY = inset + topH + S * 0.016;
    const vfH = Math.max(S * 0.2, H - vfY - dockH - inset - S * 0.016);

    if (showGrid) {
      drawThirdsGrid(ctx, inset + S * 0.01, vfY, W - (inset + S * 0.01) * 2, vfH, ink, hairline * 0.7, 0.14);
    }
    if (focus.visible) {
      drawFocusExposureBox(ctx, focus.x * W, focus.y * H, S * 0.13, accent, hairline);
    }

    drawGlassPanel(ctx, inset + S * 0.012, inset + S * 0.012, W - (inset + S * 0.012) * 2, topH * 0.76, topH * 0.38, {
      tint: '#0d1016',
      alpha: glassA * 0.85,
      rimColor: ink,
      rimAlpha: 0.35,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    const badgeH = topH * 0.46;
    const badgeY = inset + S * 0.012 + (topH * 0.76 - badgeH) / 2;
    let bx = inset + S * 0.036;
    if (badgeLeft.enabled) {
      bx += drawGlassBadge(ctx, bx, badgeY, badgeH, badgeLeft.text, ink, hairline, {
        active: true,
        textColor: accent,
        tint: accent,
        alpha: 0.18,
        maxWidth: W * 0.32,
      }) + S * 0.014;
    }
    if (badgeMid.enabled) {
      drawGlassBadge(ctx, bx, badgeY, badgeH, badgeMid.text, ink, hairline, {
        alpha: glassA,
        maxWidth: W * 0.26,
      });
    }
    if (badgeRight.enabled) {
      drawGlassText(ctx, badgeRight.text, W - inset - S * 0.04, badgeY + badgeH / 2, {
        font: `600 ${Math.max(6.5, badgeH * 0.5)}px ${UI_FONT}`,
        color: ink,
        alpha: 0.88,
        align: 'right',
        shadowBlur: 2,
        maxWidth: W * 0.32,
      });
    }

    if (caption.enabled) {
      drawGlassBadge(ctx, inset + S * 0.03, vfY + S * 0.016, S * 0.052, caption.text, ink, hairline, {
        alpha: glassA,
        maxWidth: W - inset * 2 - S * 0.06,
      });
    }

    if (showZoomBar) {
      const zoomH = S * 0.062;
      const zoomW = S * 0.34;
      const zoomX = (W - zoomW) / 2;
      const zoomY = H - inset - dockH - zoomH - S * 0.022;
      drawGlassPill(ctx, zoomX, zoomY, zoomW, zoomH, {
        tint: '#0c0f14',
        alpha: glassA,
        rimColor: ink,
        rimAlpha: 0.4,
        sheen: 0.15,
        borderWidth: hairline * 0.85,
      });
      const zooms = ['0.5', '1×', '2', '5'];
      zooms.forEach((z, idx) => {
        const zx = zoomX + zoomW * ((idx + 0.5) / zooms.length);
        const zy = zoomY + zoomH / 2;
        const isActive = idx === 1;
        if (isActive) {
          drawGlassPanel(ctx, zx - zoomH * 0.42, zy - zoomH * 0.42, zoomH * 0.84, zoomH * 0.84, zoomH * 0.42, {
            tint: accent,
            alpha: 0.22,
            rimColor: accent,
            rimAlpha: 0.78,
            sheen: 0.18,
            borderWidth: hairline * 0.9,
          });
        }
        drawGlassText(ctx, z, zx, zy + S * 0.002, {
          font: `${isActive ? 700 : 500} ${Math.max(6.5, zoomH * (isActive ? 0.42 : 0.36))}px ${UI_FONT}`,
          color: isActive ? accent : ink,
          alpha: isActive ? 0.98 : 0.76,
          align: 'center',
          shadowBlur: 2,
        });
      });
    }

    const dockY = H - inset - dockH;
    drawGlassPanel(ctx, inset + S * 0.012, dockY, W - (inset + S * 0.012) * 2, dockH, S * 0.032, {
      tint: '#0c0f15',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.15,
      borderWidth: hairline * 0.9,
    });

    if (mode.enabled) {
      const modeY = dockY + dockH * 0.2;
      const modeFs = Math.max(6, S * 0.022);
      drawGlassText(ctx, 'VIDEO', W * 0.24, modeY, { font: `500 ${modeFs}px ${UI_FONT}`, color: ink, alpha: 0.52, align: 'center', shadowBlur: 2 });
      drawGlassText(ctx, mode.text, W * 0.5, modeY, { font: `700 ${modeFs}px ${UI_FONT}`, color: accent, alpha: 0.98, align: 'center', shadowBlur: 2, maxWidth: W * 0.34 });
      drawGlassText(ctx, 'PORTRAIT', W * 0.76, modeY, { font: `500 ${modeFs}px ${UI_FONT}`, color: ink, alpha: 0.52, align: 'center', shadowBlur: 2 });
    }

    const ctrlY = dockY + dockH * 0.62;
    const shutterR = Math.min(dockH * 0.27, S * 0.072);
    drawGlassShutter(ctx, W / 2, ctrlY, shutterR, ink, hairline, 'photo', accent);

    const thumbS = shutterR * 1.15;
    drawGlassPanel(ctx, inset + S * 0.07, ctrlY - thumbS / 2, thumbS, thumbS, thumbS * 0.26, {
      tint: '#11161f',
      alpha: glassA * 0.9,
      rimColor: ink,
      rimAlpha: 0.5,
      sheen: 0.22,
      borderWidth: hairline * 0.9,
    });
    drawGlassCircleIcon(ctx, W - inset - S * 0.07 - thumbS / 2, ctrlY, thumbS * 0.52, ink, hairline, 'flip', glassA);
  } else {
    const railW = Math.min(W * 0.15, S * 0.19);
    const vfW = W - inset * 2 - railW - S * 0.018;
    const vfH = H - inset * 2;

    if (showGrid) {
      drawThirdsGrid(ctx, inset + S * 0.01, inset + S * 0.01, vfW - S * 0.02, vfH - S * 0.02, ink, hairline * 0.7, 0.13);
    }
    if (focus.visible) {
      drawFocusExposureBox(ctx, focus.x * W, focus.y * H, S * 0.125, accent, hairline);
    }

    const pillH = S * 0.056;
    const py = inset + S * 0.028;
    let px = inset + S * 0.032;
    if (badgeLeft.enabled) {
      px += drawGlassBadge(ctx, px, py, pillH, badgeLeft.text, ink, hairline, {
        tint: accent,
        alpha: 0.18,
        textColor: accent,
        active: true,
        maxWidth: vfW * 0.34,
      }) + S * 0.014;
    }
    if (badgeMid.enabled) {
      px += drawGlassBadge(ctx, px, py, pillH, badgeMid.text, ink, hairline, {
        alpha: glassA,
        maxWidth: vfW * 0.26,
      }) + S * 0.014;
    }
    if (badgeRight.enabled) {
      drawGlassBadge(ctx, px, py, pillH, badgeRight.text, ink, hairline, {
        alpha: glassA,
        maxWidth: vfW * 0.34,
      });
    }

    if (caption.enabled) {
      drawGlassBadge(ctx, inset + S * 0.032, H - inset - S * 0.028 - pillH, pillH, caption.text, ink, hairline, {
        alpha: glassA,
        maxWidth: vfW * 0.72,
      });
    }

    if (showZoomBar) {
      const zoomW = S * 0.062;
      const zoomH = Math.min(vfH * 0.56, S * 0.34);
      const zoomX = W - inset - railW - zoomW - S * 0.024;
      const zoomY = (H - zoomH) / 2;
      drawGlassPill(ctx, zoomX, zoomY, zoomW, zoomH, {
        tint: '#0c0f15',
        alpha: glassA,
        rimColor: ink,
        rimAlpha: 0.4,
        sheen: 0.16,
        borderWidth: hairline * 0.85,
      });
      const zooms = ['5', '2', '1×', '0.5'];
      zooms.forEach((z, idx) => {
        const zx = zoomX + zoomW / 2;
        const zy = zoomY + zoomH * ((idx + 0.5) / zooms.length);
        const isActive = idx === 2;
        if (isActive) {
          drawGlassPanel(ctx, zx - zoomW * 0.42, zy - zoomW * 0.42, zoomW * 0.84, zoomW * 0.84, zoomW * 0.42, {
            tint: accent,
            alpha: 0.22,
            rimColor: accent,
            rimAlpha: 0.8,
            sheen: 0.2,
            borderWidth: hairline * 0.9,
          });
        }
        drawGlassText(ctx, z, zx, zy + S * 0.002, {
          font: `${isActive ? 700 : 500} ${Math.max(6.5, zoomW * (isActive ? 0.42 : 0.35))}px ${UI_FONT}`,
          color: isActive ? accent : ink,
          alpha: isActive ? 0.98 : 0.76,
          align: 'center',
          shadowBlur: 2,
        });
      });
    }

    const railX = W - inset - railW;
    const railY = inset + S * 0.012;
    const railH = H - (inset + S * 0.012) * 2;
    drawGlassPanel(ctx, railX, railY, railW, railH, S * 0.032, {
      tint: '#0c0f15',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.16,
      borderWidth: hairline * 0.9,
    });

    const railCx = railX + railW / 2;
    const shutterR = Math.min(railW * 0.33, S * 0.064);

    if (mode.enabled) {
      drawGlassText(ctx, mode.text, railCx, railY + S * 0.048, {
        font: `700 ${Math.max(6.5, S * 0.02)}px ${UI_FONT}`,
        color: accent,
        alpha: 0.96,
        align: 'center',
        shadowBlur: 2,
        maxWidth: railW - S * 0.02,
      });
    }
    drawGlassCircleIcon(ctx, railCx, railY + railH * 0.22, shutterR * 0.56, ink, hairline, 'flip', glassA);
    drawGlassShutter(ctx, railCx, H / 2, shutterR, ink, hairline, 'photo', accent);

    const thumbS = shutterR * 1.1;
    drawGlassPanel(ctx, railCx - thumbS / 2, railY + railH * 0.78 - thumbS / 2, thumbS, thumbS, thumbS * 0.26, {
      tint: '#121822',
      alpha: glassA * 0.9,
      rimColor: ink,
      rimAlpha: 0.5,
      sheen: 0.22,
      borderWidth: hairline * 0.9,
    });
  }
};

// ============================================================================
// Mobile Video UI (手机录像界面)
// ============================================================================
export const drawPhoneVideoFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(PHONE_VIDEO_GLASS, layer), 0.84);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showAudio = resolveFrameToggle(layer, 'audioMeter', true);
  const audioLevel = resolveFrameParam(layer, 'audioLevel', 70, 0, 100);
  const inset = S * 0.026;
  const outerR = S * 0.038;

  const timer = resolveFrameField(layer, 'timer', '00:18', true);
  const quality = resolveFrameField(layer, 'quality', isPortrait ? '4K·60' : '4K · 60', true);
  const tag = resolveFrameField(layer, 'tag', 'EIS', true);
  const zoom = resolveFrameField(layer, 'zoom', '1.0×', true);
  const focus = resolveFocusPosition(PHONE_VIDEO_FOCUS, layer, isPortrait);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(inset * 0.6, inset * 0.6, W - inset * 1.2, H - inset * 1.2, outerR);
  ctx.strokeStyle = hexToRgba(ink, 0.28);
  ctx.lineWidth = hairline * 0.95;
  ctx.stroke();
  ctx.restore();

  const recH = S * 0.06;
  const recY = inset + S * 0.028;

  if (focus.visible) {
    drawFocusExposureBox(ctx, focus.x * W, focus.y * H, S * 0.12, accent, hairline);
  }

  if (isPortrait) {
    const dockH = Math.min(H * 0.19, S * 0.25);
    const dockY = H - inset - dockH;
    const vfPad = inset + S * 0.018;
    const vfBottom = dockY - S * 0.018;
    if (showBrackets) {
      drawRectBrackets(ctx, vfPad, vfPad, W - vfPad * 2, Math.max(S * 0.2, vfBottom - vfPad), S * 0.032, S * 0.01, hairline * 1.05, ink, 0.62);
    }

    if (timer.enabled) {
      const recWEstimate = recH * Math.max(2.6, Math.min(5.2, timer.text.length * 0.55 + 1.1));
      drawRecPill(ctx, (W - recWEstimate) / 2, recY, recH, timer.text, accent, ink, hairline);
    }
    const badgeH = recH * 0.84;
    const badgeY = recY + (recH - badgeH) / 2;
    if (quality.enabled) {
      drawGlassBadge(ctx, W - inset - S * 0.036 - badgeH * 2.5, badgeY, badgeH, quality.text, ink, hairline, {
        alpha: glassA,
        maxWidth: W * 0.3,
      });
    }
    if (showAudio) {
      drawAudioBars(ctx, inset + S * 0.038, badgeY + badgeH * 0.24, S * 0.11, badgeH * 0.52, ink, accent, audioLevel);
    }

    if (zoom.enabled) {
      const zpH = S * 0.056;
      const zpW = S * 0.22;
      drawGlassPill(ctx, (W - zpW) / 2, dockY - zpH - S * 0.02, zpW, zpH, {
        tint: '#0d1016',
        alpha: glassA,
        rimColor: ink,
        rimAlpha: 0.42,
        sheen: 0.16,
        borderWidth: hairline * 0.85,
      });
      drawGlassText(ctx, zoom.text, W / 2, dockY - zpH / 2 - S * 0.02, {
        font: `600 ${Math.max(6.5, zpH * 0.44)}px ${MONO_FONT}`,
        color: ink,
        alpha: 0.94,
        align: 'center',
        shadowBlur: 2,
        maxWidth: zpW - zpH * 0.6,
      });
    }

    drawGlassPanel(ctx, inset + S * 0.014, dockY, W - (inset + S * 0.014) * 2, dockH, S * 0.032, {
      tint: '#0b0e14',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.15,
      borderWidth: hairline * 0.9,
    });

    const cy = dockY + dockH * 0.52;
    const r = Math.min(dockH * 0.3, S * 0.072);
    drawGlassShutter(ctx, W / 2, cy, r, ink, hairline, 'video', accent);
    drawGlassCircleIcon(ctx, W * 0.22, cy, r * 0.62, ink, hairline, 'pause', glassA);
    drawGlassCircleIcon(ctx, W * 0.78, cy, r * 0.62, ink, hairline, 'still', glassA);
  } else {
    const railW = Math.min(W * 0.145, S * 0.185);
    const railX = W - inset - railW;
    const railY = inset + S * 0.014;
    const railH = H - (inset + S * 0.014) * 2;
    const vfPad = inset + S * 0.018;
    const vfRight = railX - S * 0.018;
    const vfW = Math.max(S * 0.2, vfRight - vfPad);

    if (showBrackets) {
      drawRectBrackets(ctx, vfPad, vfPad, vfW, H - vfPad * 2, S * 0.032, S * 0.01, hairline * 1.05, ink, 0.62);
    }

    let topX = vfPad + S * 0.024;
    if (timer.enabled) {
      topX += drawRecPill(ctx, topX, recY + S * 0.004, recH, timer.text, accent, ink, hairline) + S * 0.016;
    }
    const badgeH = recH * 0.84;
    const badgeY = recY + S * 0.004 + (recH - badgeH) / 2;
    if (quality.enabled) {
      topX += drawGlassBadge(ctx, topX, badgeY, badgeH, quality.text, ink, hairline, {
        alpha: glassA,
        maxWidth: vfW * 0.42,
      }) + S * 0.014;
    }
    if (tag.enabled && topX < vfRight - S * 0.08) {
      drawGlassBadge(ctx, topX, badgeY, badgeH, tag.text, ink, hairline, {
        alpha: glassA,
        maxWidth: Math.max(S * 0.08, vfRight - topX - S * 0.02),
      });
    }

    drawGlassPanel(ctx, railX, railY, railW, railH, S * 0.032, {
      tint: '#0b0e14',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.16,
      borderWidth: hairline * 0.9,
    });

    const railCx = railX + railW / 2;
    const r = Math.min(railW * 0.33, S * 0.064);
    drawGlassCircleIcon(ctx, railCx, railY + railH * 0.2, r * 0.58, ink, hairline, 'pause', glassA);
    drawGlassShutter(ctx, railCx, H / 2, r, ink, hairline, 'video', accent);
    drawGlassCircleIcon(ctx, railCx, railY + railH * 0.8, r * 0.58, ink, hairline, 'still', glassA);

    const pillH = S * 0.056;
    const pillY = H - vfPad - S * 0.02 - pillH;
    let botX = vfPad + S * 0.024;
    if (zoom.enabled) {
      botX += drawGlassBadge(ctx, botX, pillY, pillH, zoom.text, ink, hairline, {
        alpha: glassA,
        maxWidth: vfW * 0.36,
      }) + S * 0.016;
    }
    if (showAudio) {
      drawGlassPanel(ctx, botX, pillY, S * 0.15, pillH, pillH / 2, {
        tint: '#0c1017',
        alpha: glassA * 0.9,
        rimColor: ink,
        rimAlpha: 0.35,
        sheen: 0.12,
        borderWidth: hairline * 0.85,
      });
      drawAudioBars(ctx, botX + S * 0.018, pillY + pillH * 0.28, S * 0.114, pillH * 0.44, ink, accent, audioLevel);
    }
  }
};
