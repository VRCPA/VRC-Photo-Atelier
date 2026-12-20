/**
 * Translucent Camera & Cinema Viewfinder procedural frames:
 * Mirrorless EVF, Cinema Monitor, Optical Rangefinder, and Retro DV Camcorder.
 * Every HUD label, movable focus box, and translucent glass backing honors FrameConfig.
 */
import type { FrameRenderer } from './primitives';
import {
  MONO_FONT,
  UI_FONT,
  drawAudioBars,
  drawBatteryIcon,
  drawCornerBrackets,
  drawExposureScale,
  drawGlassBadge,
  drawGlassPanel,
  drawGlassPill,
  drawGlassText,
  drawOpenFocusReticle,
  drawRecPill,
  ellipsisText,
  hexToRgba,
} from './primitives';
import {
  resolveFocusPosition,
  resolveFrameField,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
} from './config';

const MIRRORLESS_FOCUS = { defaultX: 0.5, defaultY: 0.5, minX: 0.14, maxX: 0.86, minY: 0.2, maxY: 0.8 };
const MIRRORLESS_GLASS = { defaultOpacity: 28, labelKey: 'layers.frameGlassOpacity' as const };

const CINEMA_FOCUS = { defaultX: 0.5, defaultY: 0.5, minX: 0.14, maxX: 0.86, minY: 0.2, maxY: 0.8 };
const CINEMA_GLASS = { defaultOpacity: 36, labelKey: 'layers.frameGlassOpacity' as const };

const RANGEFINDER_FOCUS = { defaultX: 0.5, defaultY: 0.5, minX: 0.18, maxX: 0.82, minY: 0.22, maxY: 0.78 };
const RANGEFINDER_GLASS = { defaultOpacity: 26, labelKey: 'layers.frameGlassOpacity' as const };

const CAMCORDER_FOCUS = { defaultX: 0.5, defaultY: 0.5, minX: 0.16, maxX: 0.84, minY: 0.22, maxY: 0.78 };
const CAMCORDER_GLASS = { defaultOpacity: 28, labelKey: 'layers.frameGlassOpacity' as const };

function hudAlpha(pct: number, max = 0.86): number {
  return (Math.max(0, Math.min(100, pct)) / 100) * max;
}

// ============================================================================
// 1. Mirrorless EVF (微单取景器)
// ============================================================================
export const drawMirrorlessFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(MIRRORLESS_GLASS, layer), 0.84);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showEvScale = resolveFrameToggle(layer, 'evScale', true);
  const showBattery = resolveFrameToggle(layer, 'battery', true);
  const evOffset = resolveFrameParam(layer, 'evOffset', 0.3, -2, 2);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 78, 5, 100);
  const margin = S * 0.032;
  const barH = S * 0.068;
  const barR = S * 0.018;

  // Floating translucent glass top HUD bar
  drawGlassPanel(ctx, margin, margin, W - margin * 2, barH, barR, {
    tint: '#0c1017',
    alpha: glassA,
    rimColor: ink,
    rimAlpha: 0.38,
    sheen: 0.14,
    borderWidth: hairline * 0.9,
  });

  const mode = resolveFrameField(layer, 'mode', 'M', true);
  const af = resolveFrameField(layer, 'af', 'AF-C', true);
  const format = resolveFrameField(layer, 'format', 'RAW', true);
  const caption = resolveFrameField(layer, 'caption', '', false);
  const shutter = resolveFrameField(layer, 'shutter', '1/250', true);
  const aperture = resolveFrameField(layer, 'aperture', 'F1.8', true);
  const iso = resolveFrameField(layer, 'iso', 'ISO 200', true);

  const badgeH = barH * 0.62;
  const badgeY = margin + (barH - badgeH) / 2;
  let cursorX = margin + barH * 0.26;
  if (mode.enabled) {
    cursorX += drawGlassBadge(ctx, cursorX, badgeY, badgeH, mode.text, ink, hairline, {
      tint: accent,
      alpha: 0.32,
      textColor: ink,
      active: true,
      maxWidth: W * 0.18,
    }) + S * 0.014;
  }
  if (af.enabled) {
    cursorX += drawGlassBadge(ctx, cursorX, badgeY, badgeH, af.text, ink, hairline, {
      maxWidth: W * 0.2,
    }) + S * 0.014;
  }
  if (format.enabled && W > S * 0.85) {
    cursorX += drawGlassBadge(ctx, cursorX, badgeY, badgeH, format.text, ink, hairline, {
      maxWidth: W * 0.24,
    }) + S * 0.014;
  }

  const batH = barH * 0.38;
  const batW = batH * 1.9;
  const batX = W - margin - barH * 0.28 - batW;
  const batY = margin + (barH - batH) / 2;
  const pctRightX = batX - S * 0.014;
  if (showBattery) {
    drawBatteryIcon(ctx, batX, batY, batW, batH, batteryLevel / 100, ink, hairline * 0.95);
    drawGlassText(ctx, `${Math.round(batteryLevel)}%`, pctRightX, margin + barH / 2, {
      font: `500 ${Math.max(6.5, barH * 0.34)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.82,
      align: 'right',
      shadowBlur: 2,
    });
  }

  // Optional custom/metadata caption centered smoothly in the remaining top-bar space
  if (caption.enabled) {
    const capLeft = cursorX + S * 0.01;
    const capRight = showBattery ? pctRightX - S * 0.085 : W - margin - barH * 0.28;
    if (capRight > capLeft + S * 0.08) {
      drawGlassText(ctx, caption.text, (capLeft + capRight) / 2, margin + barH / 2, {
        font: `500 ${Math.max(6.5, barH * 0.33)}px ${UI_FONT}`,
        color: ink,
        alpha: 0.88,
        align: 'center',
        shadowBlur: 2,
        maxWidth: capRight - capLeft,
      });
    }
  }

  // Viewfinder optical framing brackets
  if (showBrackets) {
    const vfTop = margin + barH + S * 0.024;
    const vfBot = H - margin - S * 0.082 - S * 0.024;
    const vfH = Math.max(S * 0.2, vfBot - vfTop);
    const vfInsetX = margin + S * 0.012;
    const arm = S * 0.044;

    ctx.save();
    ctx.strokeStyle = hexToRgba(ink, 0.78);
    ctx.lineWidth = hairline * 1.15;
    ctx.lineCap = 'round';
    for (const [cx, cy, sx, sy] of [
      [vfInsetX, vfTop, 1, 1],
      [W - vfInsetX, vfTop, -1, 1],
      [vfInsetX, vfTop + vfH, 1, -1],
      [W - vfInsetX, vfTop + vfH, -1, -1],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * arm);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * arm, cy);
      ctx.stroke();
    }

    ctx.strokeStyle = hexToRgba(ink, 0.42);
    ctx.lineWidth = hairline * 0.9;
    for (const x of [vfInsetX + S * 0.008, W - vfInsetX - S * 0.008]) {
      const dir = x < W / 2 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(x, H / 2);
      ctx.lineTo(x + dir * S * 0.022, H / 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Movable hollow AF focus reticle
  const focus = resolveFocusPosition(MIRRORLESS_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    drawOpenFocusReticle(ctx, fx, fy, S * 0.064, S * 0.048, S * 0.018, hairline * 1.05, ink, 0.7);
    ctx.save();
    ctx.fillStyle = hexToRgba(accent, 0.88);
    ctx.beginPath();
    ctx.arc(fx + S * 0.064, fy - S * 0.048, Math.max(1.1, hairline * 1.15), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Bottom translucent glass telemetry bar
  const botH = S * 0.082;
  const botY = H - margin - botH;
  drawGlassPanel(ctx, margin, botY, W - margin * 2, botH, barR, {
    tint: '#0c1017',
    alpha: Math.min(0.88, glassA * 1.08),
    rimColor: ink,
    rimAlpha: 0.4,
    sheen: 0.14,
    borderWidth: hairline * 0.9,
  });

  const telemetryFs = Math.max(7, botH * 0.34);
  const telemetryFont = `600 ${telemetryFs}px ${MONO_FONT}`;
  const cy = botY + botH * 0.54;
  const padX = margin + botH * 0.36;
  const showScale = showEvScale && !isPortrait && W > S * 1.1;
  const leftLimit = showScale ? W * 0.34 : W * 0.62;

  let lx = padX;
  if (shutter.enabled) {
    const maxW = aperture.enabled ? (leftLimit - lx) * 0.56 : leftLimit - lx;
    const label = ellipsisText(ctx, shutter.text, telemetryFont, Math.max(18, maxW));
    drawGlassText(ctx, label, lx, cy, { font: telemetryFont, color: ink, alpha: 0.95, shadowBlur: 2 });
    ctx.save();
    ctx.font = telemetryFont;
    lx += ctx.measureText(label).width + S * 0.032;
    ctx.restore();
  }
  if (aperture.enabled && lx < leftLimit) {
    drawGlassText(ctx, aperture.text, lx, cy, {
      font: telemetryFont,
      color: ink,
      alpha: 0.95,
      shadowBlur: 2,
      maxWidth: Math.max(18, leftLimit - lx),
    });
  }

  if (showScale) {
    drawExposureScale(ctx, W / 2, botY + botH * 0.56, Math.min(W * 0.25, S * 0.33), botH * 0.22, ink, accent, hairline, evOffset);
  }

  if (iso.enabled) {
    const rightX = W - padX;
    const maxRightW = showScale ? W * 0.27 : W * 0.32;
    drawGlassText(ctx, iso.text, rightX, cy, {
      font: telemetryFont,
      color: ink,
      alpha: 0.95,
      align: 'right',
      shadowBlur: 2,
      maxWidth: maxRightW,
    });
  }
};

// ============================================================================
// 2. Cinema Monitor (电影机监视器)
// ============================================================================
export const drawCinemaFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(CINEMA_GLASS, layer), 0.9);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showAudio = resolveFrameToggle(layer, 'audioMeter', true);
  const showSideRuler = resolveFrameToggle(layer, 'sideRuler', true);
  const audioLevel = resolveFrameParam(layer, 'audioLevel', 70, 0, 100);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 86, 5, 100);
  const barH = Math.max(S * 0.075, H * (isPortrait ? 0.075 : 0.098));

  drawGlassPanel(ctx, 0, 0, W, barH, 0, { tint: '#080b10', alpha: glassA, rimColor: ink, rimAlpha: 0, sheen: 0.08, borderWidth: 0 });
  drawGlassPanel(ctx, 0, H - barH, W, barH, 0, { tint: '#080b10', alpha: glassA, rimColor: ink, rimAlpha: 0, sheen: 0.08, borderWidth: 0 });

  ctx.save();
  const divGrad = ctx.createLinearGradient(0, 0, W, 0);
  divGrad.addColorStop(0, hexToRgba(ink, 0.18));
  divGrad.addColorStop(0.5, hexToRgba(ink, 0.46));
  divGrad.addColorStop(1, hexToRgba(ink, 0.18));
  ctx.strokeStyle = divGrad;
  ctx.lineWidth = hairline * 0.95;
  for (const y of [barH, H - barH]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }
  ctx.restore();

  const rec = resolveFrameField(layer, 'rec', 'REC', true);
  const timecode = resolveFrameField(layer, 'timecode', '01:08:24:12', true);
  const format = resolveFrameField(layer, 'format', isPortrait ? '24P · LOG' : '4K · 24FPS · LOG', true);
  const optics = resolveFrameField(layer, 'optics', isPortrait ? 'T1.4 · EI 800' : '180° · T1.4 · EI 800', true);
  const wb = resolveFrameField(layer, 'wb', '5600K', true);

  const padX = S * 0.036;
  const recH = barH * 0.56;
  const recY = (barH - recH) / 2;
  let topLeftX = padX;
  if (rec.enabled) {
    topLeftX += drawRecPill(ctx, topLeftX, recY, recH, rec.text, accent, ink, hairline) + S * 0.02;
  }
  const topFs = Math.max(6.5, barH * 0.3);
  if (timecode.enabled && (!isPortrait || W > S * 0.85)) {
    drawGlassText(ctx, timecode.text, topLeftX, barH / 2, {
      font: `500 ${topFs}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.88,
      shadowBlur: 2,
      maxWidth: W * 0.34,
    });
  }

  const batH = barH * 0.32;
  const batW = batH * 1.9;
  const batX = W - padX - batW;
  drawBatteryIcon(ctx, batX, (barH - batH) / 2, batW, batH, batteryLevel / 100, ink, hairline * 0.9);
  if (format.enabled) {
    drawGlassText(ctx, format.text, batX - S * 0.02, barH / 2, {
      font: `600 ${Math.max(6, barH * 0.27)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.85,
      align: 'right',
      shadowBlur: 2,
      maxWidth: W * 0.36,
    });
  }

  // Safe-area corner crop marks
  const safeX = S * 0.044;
  const safeTop = barH + S * 0.034;
  const safeBot = H - barH - S * 0.034;
  const arm = S * 0.034;
  ctx.save();
  if (showBrackets) {
    ctx.strokeStyle = hexToRgba(ink, 0.62);
    ctx.lineWidth = hairline * 1.0;
    for (const [cx, cy, sx, sy] of [
      [safeX, safeTop, 1, 1],
      [W - safeX, safeTop, -1, 1],
      [safeX, safeBot, 1, -1],
      [W - safeX, safeBot, -1, -1],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * arm);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + sx * arm, cy);
      ctx.stroke();
    }
  }

  // Movable hollow split center crosshair
  const focus = resolveFocusPosition(CINEMA_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    const gap = S * 0.016;
    const tick = S * 0.028;
    ctx.strokeStyle = hexToRgba(ink, 0.56);
    ctx.lineWidth = hairline * 0.95;
    ctx.beginPath();
    ctx.moveTo(fx - gap - tick, fy); ctx.lineTo(fx - gap, fy);
    ctx.moveTo(fx + gap, fy); ctx.lineTo(fx + gap + tick, fy);
    ctx.moveTo(fx, fy - gap - tick); ctx.lineTo(fx, fy - gap);
    ctx.moveTo(fx, fy + gap); ctx.lineTo(fx, fy + gap + tick);
    ctx.stroke();
  }

  if (showSideRuler) {
    const rulerX = W - S * 0.024;
    const rulerTop = H * 0.34;
    const rulerBot = H * 0.66;
    for (let i = 0; i <= 8; i++) {
      const ry = rulerTop + ((rulerBot - rulerTop) * i) / 8;
      const len = i === 4 ? S * 0.016 : S * 0.008;
      ctx.strokeStyle = i === 4 ? hexToRgba(accent, 0.85) : hexToRgba(ink, 0.4);
      ctx.beginPath();
      ctx.moveTo(rulerX - len, ry);
      ctx.lineTo(rulerX, ry);
      ctx.stroke();
    }
  }
  ctx.restore();

  const botMid = H - barH / 2;
  const botFs = Math.max(6.5, barH * 0.28);
  if (optics.enabled) {
    drawGlassText(ctx, optics.text, padX, botMid, {
      font: `500 ${botFs}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.9,
      shadowBlur: 2,
      maxWidth: W * (wb.enabled && !isPortrait ? 0.34 : 0.6),
    });
  }

  if (wb.enabled && !isPortrait && W > S * 1.05) {
    const wbH = barH * 0.52;
    const wbFont = `600 ${Math.max(6, wbH * 0.5)}px ${MONO_FONT}`;
    const wbLabel = ellipsisText(ctx, wb.text, wbFont, W * 0.24);
    ctx.save();
    ctx.font = wbFont;
    const tw = ctx.measureText(wbLabel).width;
    ctx.restore();
    const wbW = Math.max(wbH * 2.2, Math.min(W * 0.28, tw + wbH * 0.9));
    drawGlassPill(ctx, (W - wbW) / 2, H - barH + (barH - wbH) / 2, wbW, wbH, {
      tint: '#101520',
      alpha: Math.max(0.24, glassA * 0.85),
      rimColor: ink,
      rimAlpha: 0.36,
      sheen: 0.14,
      borderWidth: hairline * 0.8,
    });
    drawGlassText(ctx, wbLabel, W / 2, botMid, {
      font: wbFont,
      color: ink,
      alpha: 0.88,
      align: 'center',
      shadowBlur: 2,
    });
  }

  if (showAudio) {
    const vuW = S * 0.125;
    const vuH = barH * 0.34;
    drawAudioBars(ctx, W - padX - vuW, botMid - vuH / 2, vuW, vuH, ink, accent, audioLevel);
  }
};

// ============================================================================
// 3. Optical Rangefinder (旁轴光学取景)
// ============================================================================
export const drawRangefinderFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(RANGEFINDER_GLASS, layer), 0.82);
  const inset = S * 0.068;
  const fw = W - inset * 2;
  const r = S * 0.022;
  const cornerSpan = S * 0.15;

  for (const [alpha, widthMul, color] of [
    [0.2, 4.2, accent],
    [0.92, 1.15, ink],
  ] as const) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(color, alpha);
    ctx.lineWidth = hairline * widthMul;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [cx, cy, sx, sy] of [
      [inset, inset, 1, 1],
      [W - inset, inset, -1, 1],
      [inset, H - inset, 1, -1],
      [W - inset, H - inset, -1, -1],
    ] as const) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * cornerSpan);
      ctx.lineTo(cx, cy + sy * r);
      ctx.quadraticCurveTo(cx, cy, cx + sx * r, cy);
      ctx.lineTo(cx + sx * cornerSpan, cy);
      ctx.stroke();
    }
    const midSpan = S * 0.045;
    for (const y of [inset, H - inset]) {
      ctx.beginPath();
      ctx.moveTo(W / 2 - midSpan, y);
      ctx.lineTo(W / 2 + midSpan, y);
      ctx.stroke();
    }
    for (const x of [inset, W - inset]) {
      ctx.beginPath();
      ctx.moveTo(x, H / 2 - midSpan * 0.8);
      ctx.lineTo(x, H / 2 + midSpan * 0.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.strokeStyle = hexToRgba(ink, 0.5);
  ctx.lineWidth = hairline * 0.9;
  const px = inset + S * 0.024;
  const py = inset + S * 0.024;
  ctx.beginPath();
  ctx.moveTo(px, py + S * 0.036);
  ctx.lineTo(px, py);
  ctx.lineTo(px + S * 0.036, py);
  ctx.stroke();
  ctx.restore();

  // Movable hollow rangefinder patch
  const focus = resolveFocusPosition(RANGEFINDER_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    const patchW = S * 0.11;
    const patchH = S * 0.074;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(fx - patchW / 2, fy - patchH / 2, patchW, patchH, S * 0.008);
    const patchGrad = ctx.createLinearGradient(
      fx - patchW / 2,
      fy - patchH / 2,
      fx + patchW / 2,
      fy + patchH / 2,
    );
    patchGrad.addColorStop(0, hexToRgba(accent, 0.58));
    patchGrad.addColorStop(0.5, hexToRgba(ink, 0.3));
    patchGrad.addColorStop(1, hexToRgba(ink, 0.6));
    ctx.strokeStyle = patchGrad;
    ctx.lineWidth = hairline * 1.1;
    ctx.stroke();
    ctx.restore();
  }

  const lens = resolveFrameField(layer, 'lens', '35mm · F1.4', true);
  if (lens.enabled) {
    drawGlassBadge(ctx, inset + S * 0.044, inset + S * 0.042, S * 0.052, lens.text, ink, hairline, {
      tint: '#0f1622',
      alpha: glassA,
      maxWidth: fw * 0.65,
    });
  }

  const meter = resolveFrameField(layer, 'meter', '1/500   ◀ ● ▶   +0.3', true);
  if (meter.enabled) {
    const ledH = S * 0.054;
    const ledFont = `500 ${Math.max(6.5, ledH * 0.42)}px ${MONO_FONT}`;
    const maxLedW = fw * 0.78;
    const clipped = ellipsisText(ctx, meter.text, ledFont, maxLedW - ledH * 0.9);
    ctx.save();
    ctx.font = ledFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const ledW = Math.min(maxLedW, Math.max(S * 0.24, tw + ledH * 1.05));
    const ledX = (W - ledW) / 2;
    const ledY = H - inset - ledH - S * 0.028;
    drawGlassPill(ctx, ledX, ledY, ledW, ledH, {
      tint: '#0c121b',
      alpha: glassA,
      rimColor: accent,
      rimAlpha: 0.42,
      sheen: 0.15,
      borderWidth: hairline * 0.85,
    });
    drawGlassText(ctx, clipped, W / 2, ledY + ledH / 2 + S * 0.002, {
      font: ledFont,
      color: ink,
      alpha: 0.92,
      align: 'center',
      shadowBlur: 3,
    });
  }
};

// ============================================================================
// 4. Retro DV Camcorder (复古 DV 摄像)
// ============================================================================
export const drawCamcorderFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(CAMCORDER_GLASS, layer), 0.84);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showZoomBar = resolveFrameToggle(layer, 'zoomBar', true);
  const showBattery = resolveFrameToggle(layer, 'battery', true);
  const zoomPos = resolveFrameParam(layer, 'zoomPos', 42, 0, 100);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 72, 5, 100);
  const inset = S * 0.032;

  if (showBrackets) {
    drawCornerBrackets(ctx, W, H, inset, S * 0.068, hairline * 3.2, ink, 0.16, S * 0.006);
    drawCornerBrackets(ctx, W, H, inset, S * 0.068, hairline * 1.15, ink, 0.86, S * 0.006);
  }

  const focus = resolveFocusPosition(CAMCORDER_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.046, S * 0.036, S * 0.015, hairline * 0.95, ink, 0.52);
  }

  const rec = resolveFrameField(layer, 'rec', 'REC', true);
  const mode = resolveFrameField(layer, 'mode', 'SP', true);
  const timecode = resolveFrameField(layer, 'timecode', '00:12:48', true);
  const date = resolveFrameField(layer, 'date', '2026·11·20', true);
  const tag = resolveFrameField(layer, 'tag', 'DV · 16B', true);

  const pad = inset + S * 0.042;
  const recH = S * 0.058;
  let leftX = pad;
  if (rec.enabled) {
    leftX += drawRecPill(ctx, leftX, pad, recH, rec.text, accent, ink, hairline) + S * 0.014;
  }
  if (mode.enabled) {
    leftX += drawGlassBadge(ctx, leftX, pad + recH * 0.08, recH * 0.84, mode.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.3,
    }) + S * 0.018;
  }
  if (showBattery) {
    drawBatteryIcon(
      ctx,
      leftX,
      pad + recH * 0.24,
      recH * 1.0,
      recH * 0.52,
      batteryLevel / 100,
      ink,
      hairline * 0.95,
    );
  }

  const tcFs = Math.max(7.5, S * 0.03);
  const dateFs = Math.max(6.5, S * 0.022);
  const rightX = W - pad;
  if (timecode.enabled) {
    drawGlassText(ctx, timecode.text, rightX, pad + recH * 0.34, {
      font: `600 ${tcFs}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.92,
      align: 'right',
      shadowBlur: 4,
      maxWidth: W * 0.38,
    });
  }
  if (date.enabled) {
    drawGlassText(ctx, date.text, rightX, pad + recH * 0.34 + (timecode.enabled ? tcFs * 1.08 : 0), {
      font: `500 ${dateFs}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.78,
      align: 'right',
      shadowBlur: 3,
      maxWidth: W * 0.38,
    });
  }

  const barH = S * 0.052;
  const barW = Math.min(W * 0.34, S * 0.28);
  const barY = H - pad - barH;
  if (showZoomBar) {
    drawGlassPill(ctx, pad, barY, barW, barH, {
      tint: '#0c1214',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    const zFs = Math.max(6.5, barH * 0.44);
    const midY = barY + barH / 2;
    drawGlassText(ctx, 'W', pad + barH * 0.44, midY, { font: `600 ${zFs}px ${MONO_FONT}`, color: ink, alpha: 0.86, align: 'center', shadowBlur: 2 });
    drawGlassText(ctx, 'T', pad + barW - barH * 0.44, midY, { font: `600 ${zFs}px ${MONO_FONT}`, color: ink, alpha: 0.86, align: 'center', shadowBlur: 2 });

    const trackL = pad + barH * 0.85;
    const trackR = pad + barW - barH * 0.85;
    if (trackR > trackL + 4) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(ink, 0.34);
      ctx.lineWidth = Math.max(1.2, hairline * 1.15);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(trackL, midY);
      ctx.lineTo(trackR, midY);
      ctx.stroke();

      const thumbX = trackL + (trackR - trackL) * (zoomPos / 100);
      ctx.strokeStyle = hexToRgba(ink, 0.88);
      ctx.beginPath();
      ctx.moveTo(trackL, midY);
      ctx.lineTo(thumbX, midY);
      ctx.stroke();

      ctx.fillStyle = hexToRgba(ink, 0.96);
      ctx.beginPath();
      ctx.arc(thumbX, midY, Math.max(2, barH * 0.16), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  if (tag.enabled) {
    const tagFont = `600 ${Math.max(6.5, barH * 0.52)}px ${UI_FONT}`;
    const maxTagW = W * 0.42;
    const clipped = ellipsisText(ctx, tag.text, tagFont, maxTagW - barH * 0.84);
    ctx.save();
    ctx.font = tagFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const dvW = Math.max(barH * 2.2, Math.min(maxTagW, tw + barH * 0.84));
    drawGlassBadge(ctx, rightX - dvW, barY, barH, clipped, ink, hairline, { alpha: glassA });
  }
};
