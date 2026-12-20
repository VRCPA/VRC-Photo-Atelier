/**
 * Translucent Classic & Pro Camera procedural frames:
 * Medium Format WLF, DSLR Optical OVF, 35mm Film Strip, Street Compact,
 * Retro Y2K Digicam, and Live Broadcast Camera.
 * Original VRCPA procedural optical-glass artwork with guaranteed center clearance.
 */
import type { FrameRenderer } from './primitives';
import {
  MONO_FONT,
  UI_FONT,
  drawAudioBars,
  drawBatteryIcon,
  drawCircularFocusRing,
  drawCornerBrackets,
  drawExposureScale,
  drawGlassBadge,
  drawGlassPanel,
  drawGlassPill,
  drawGlassText,
  drawHorizonLevel,
  drawOpenFocusReticle,
  drawRecPill,
  drawRoundedBrackets,
  drawSignalBars,
  drawThirdsGrid,
  ellipsisText,
  hexToRgba,
  hudAlpha,
} from './primitives';
import {
  resolveFocusPosition,
  resolveFrameField,
  resolveFrameParam,
  resolveFrameToggle,
  resolveGlassOpacity,
  type FrameFocusSchema,
  type FrameGlassSchema,
} from './config';

export const MEDIUM_FORMAT_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.2,
  maxX: 0.8,
  minY: 0.22,
  maxY: 0.78,
};
export const MEDIUM_FORMAT_GLASS: FrameGlassSchema = {
  defaultOpacity: 38,
  labelKey: 'layers.frameGlassOpacity',
};

export const SLR_OPTICAL_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.2,
  maxX: 0.8,
  minY: 0.22,
  maxY: 0.76,
};
export const SLR_OPTICAL_GLASS: FrameGlassSchema = {
  defaultOpacity: 38,
  labelKey: 'layers.frameGlassOpacity',
};

export const FILM_35MM_GLASS: FrameGlassSchema = {
  defaultOpacity: 56,
  labelKey: 'layers.frameGlassOpacity',
};

export const STREET_COMPACT_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.18,
  maxX: 0.84,
  minY: 0.2,
  maxY: 0.8,
};
export const STREET_COMPACT_GLASS: FrameGlassSchema = {
  defaultOpacity: 28,
  labelKey: 'layers.frameGlassOpacity',
};

export const DIGICAM_Y2K_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.16,
  maxX: 0.84,
  minY: 0.22,
  maxY: 0.78,
};
export const DIGICAM_Y2K_GLASS: FrameGlassSchema = {
  defaultOpacity: 30,
  labelKey: 'layers.frameGlassOpacity',
};

export const BROADCAST_LIVE_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.46,
  defaultVisible: false,
  minX: 0.16,
  maxX: 0.84,
  minY: 0.2,
  maxY: 0.74,
};
export const BROADCAST_LIVE_GLASS: FrameGlassSchema = {
  defaultOpacity: 34,
  labelKey: 'layers.frameGlassOpacity',
};

// ============================================================================
// 1. Medium Format Waist-Level Finder (中画幅腰平)
// ============================================================================
export const drawMediumFormatFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(MEDIUM_FORMAT_GLASS, layer), 0.88);
  const showGrid = resolveFrameToggle(layer, 'grid', true);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 50, 140) / 100;

  const format = resolveFrameField(layer, 'format', '6×7 · 120', true);
  const counter = resolveFrameField(layer, 'counter', 'EXP 07/12', true);
  const shutter = resolveFrameField(layer, 'shutter', '1/125s', true);
  const lens = resolveFrameField(layer, 'lens', '80mm · F2.8', true);
  const iso = resolveFrameField(layer, 'iso', 'ISO 400', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  const sidePad = S * 0.044 * borderMul;
  const topH = S * 0.082 * Math.max(0.75, borderMul);
  const botH = S * 0.092 * Math.max(0.75, borderMul);
  const winX = sidePad;
  const winY = topH;
  const winW = Math.max(1, W - sidePad * 2);
  const winH = Math.max(1, H - topH - botH);
  const winR = S * 0.016;

  // Translucent smoked ground-glass viewfinder surround (even-odd keeps window clear)
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.roundRect(winX, winY, winW, winH, winR);
  const surroundGrad = ctx.createLinearGradient(0, 0, W, H);
  surroundGrad.addColorStop(0, hexToRgba('#0c0e13', Math.min(0.92, glassA * 1.12)));
  surroundGrad.addColorStop(0.5, hexToRgba('#12151c', glassA));
  surroundGrad.addColorStop(1, hexToRgba('#0a0c11', Math.min(0.92, glassA * 1.08)));
  ctx.fillStyle = surroundGrad;
  ctx.fill('evenodd');

  // Subtle diagonal glass specular sheen on surround
  const sheenGrad = ctx.createLinearGradient(0, 0, W * 0.9, H * 0.8);
  sheenGrad.addColorStop(0, hexToRgba(ink, 0.14));
  sheenGrad.addColorStop(0.5, hexToRgba(ink, 0.03));
  sheenGrad.addColorStop(1, hexToRgba(ink, 0.11));
  ctx.fillStyle = sheenGrad;
  ctx.fill('evenodd');

  // Crisp inner optical ground-glass bevel rim
  ctx.beginPath();
  ctx.roundRect(winX, winY, winW, winH, winR);
  const bevelGrad = ctx.createLinearGradient(winX, winY, winX + winW, winY + winH);
  bevelGrad.addColorStop(0, hexToRgba(ink, 0.56));
  bevelGrad.addColorStop(0.5, hexToRgba(accent, 0.34));
  bevelGrad.addColorStop(1, hexToRgba(ink, 0.52));
  ctx.strokeStyle = bevelGrad;
  ctx.lineWidth = hairline * 1.1;
  ctx.stroke();
  ctx.restore();

  // Ultra-sheer ground-glass etched grid inside viewing window (center clear)
  if (showGrid) {
    drawThirdsGrid(ctx, winX, winY, winW, winH, ink, hairline * 0.65, 0.16);
  }

  // Delicate etched corner registration ticks inside window
  if (showBrackets) {
    drawRoundedBrackets(
      ctx,
      winX + S * 0.014,
      winY + S * 0.014,
      winW - S * 0.028,
      winH - S * 0.028,
      S * 0.028,
      S * 0.006,
      hairline * 0.9,
      accent,
      0.58,
    );
  }

  // Movable hollow optical split-prism & microprism collar
  const focus = resolveFocusPosition(MEDIUM_FORMAT_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawCircularFocusRing(ctx, focus.x * W, focus.y * H, S * 0.088, ink, accent, hairline, 'prism');
  }

  // Top translucent viewfinder strip labels
  const topFs = Math.max(6.5, topH * 0.34);
  const topFont = `600 ${topFs}px ${MONO_FONT}`;
  const topMidY = topH / 2;
  if (format.enabled) {
    drawGlassText(ctx, format.text, winX + S * 0.008, topMidY, {
      font: topFont,
      color: accent,
      alpha: 0.94,
      shadowBlur: 2,
      maxWidth: winW * 0.34,
    });
  }
  if (caption.enabled && !isPortrait) {
    drawGlassText(ctx, caption.text, W / 2, topMidY, {
      font: `500 ${Math.max(6, topH * 0.31)}px ${UI_FONT}`,
      color: ink,
      alpha: 0.82,
      align: 'center',
      shadowBlur: 2,
      maxWidth: winW * 0.34,
    });
  }
  if (counter.enabled) {
    drawGlassText(ctx, counter.text, winX + winW - S * 0.008, topMidY, {
      font: topFont,
      color: ink,
      alpha: 0.88,
      align: 'right',
      shadowBlur: 2,
      maxWidth: winW * 0.34,
    });
  }

  // Bottom translucent optical telemetry strip
  const botMidY = H - botH / 2;
  const botFs = Math.max(6.8, botH * 0.31);
  const botFont = `600 ${botFs}px ${MONO_FONT}`;
  if (shutter.enabled) {
    drawGlassText(ctx, shutter.text, winX + S * 0.008, botMidY, {
      font: botFont,
      color: ink,
      alpha: 0.94,
      shadowBlur: 2,
      maxWidth: winW * 0.28,
    });
  }
  if (lens.enabled) {
    drawGlassText(ctx, lens.text, W / 2, botMidY, {
      font: botFont,
      color: accent,
      alpha: 0.94,
      align: 'center',
      shadowBlur: 2,
      maxWidth: winW * 0.42,
    });
  }
  if (iso.enabled) {
    drawGlassText(ctx, iso.text, winX + winW - S * 0.008, botMidY, {
      font: botFont,
      color: ink,
      alpha: 0.9,
      align: 'right',
      shadowBlur: 2,
      maxWidth: winW * 0.28,
    });
  }

  // Minimal hairline separators in bottom bar
  if (W > S * 0.95) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(ink, 0.26);
    ctx.lineWidth = hairline * 0.8;
    for (const dx of [winX + winW * 0.29, winX + winW * 0.71]) {
      ctx.beginPath();
      ctx.moveTo(dx, botMidY - botH * 0.2);
      ctx.lineTo(dx, botMidY + botH * 0.2);
      ctx.stroke();
    }
    ctx.restore();
  }
};

// ============================================================================
// 2. DSLR Optical OVF (单反光学取景)
// ============================================================================
export const drawSlrOpticalFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(SLR_OPTICAL_GLASS, layer), 0.88);
  const showAfArray = resolveFrameToggle(layer, 'afArray', true);
  const showSpotCircle = resolveFrameToggle(layer, 'spotCircle', true);
  const showEvScale = resolveFrameToggle(layer, 'evScale', true);
  const evOffset = resolveFrameParam(layer, 'evOffset', 0, -2, 2);
  const margin = S * 0.032;

  const mode = resolveFrameField(layer, 'mode', 'Av · CH', true);
  const shutter = resolveFrameField(layer, 'shutter', '1/500', true);
  const aperture = resolveFrameField(layer, 'aperture', 'F2.0', true);
  const iso = resolveFrameField(layer, 'iso', 'ISO 400', true);
  const counter = resolveFrameField(layer, 'counter', '[24]', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  const botH = S * 0.088;
  const botY = H - margin - botH;

  // Optical framing brackets above recessed OVF readout strip
  const vfTop = margin + S * 0.012;
  const vfBot = botY - S * 0.022;
  drawRoundedBrackets(
    ctx,
    margin + S * 0.01,
    vfTop,
    W - (margin + S * 0.01) * 2,
    Math.max(S * 0.2, vfBot - vfTop),
    S * 0.044,
    S * 0.008,
    hairline * 1.05,
    ink,
    0.58,
  );

  // Subtle spot-metering circle centered in frame (hollow!)
  if (showSpotCircle) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(ink, 0.28);
    ctx.lineWidth = hairline * 0.85;
    ctx.beginPath();
    ctx.arc(W / 2, (vfTop + vfBot) / 2, S * 0.135, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Movable 9-point OVF AF diamond array (active center box is hollow -> exact center pixel transparent!)
  const focus = resolveFocusPosition(SLR_OPTICAL_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    const box = S * 0.042;
    // Active AF point (glowing hollow accent square)
    ctx.save();
    ctx.strokeStyle = hexToRgba(accent, 0.34);
    ctx.lineWidth = hairline * 3.0;
    ctx.beginPath();
    ctx.roundRect(fx - box / 2, fy - box / 2, box, box, box * 0.12);
    ctx.stroke();
    ctx.strokeStyle = hexToRgba(accent, 0.96);
    ctx.lineWidth = hairline * 1.15;
    ctx.stroke();

    // Surrounding inactive etched AF diamond satellites
    if (showAfArray) {
      const sub = S * 0.018;
      const dx = S * 0.105;
      const dy = S * 0.072;
      const satellites: ReadonlyArray<readonly [number, number]> = [
        [-dx, 0],
        [dx, 0],
        [0, -dy],
        [0, dy],
        [-dx * 0.62, -dy * 0.62],
        [dx * 0.62, -dy * 0.62],
        [-dx * 0.62, dy * 0.62],
        [dx * 0.62, dy * 0.62],
      ];
      ctx.strokeStyle = hexToRgba(ink, 0.42);
      ctx.lineWidth = hairline * 0.85;
      for (const [ox, oy] of satellites) {
        const sx = fx + ox;
        const sy = fy + oy;
        if (sx > margin * 2 && sx < W - margin * 2 && sy > vfTop + S * 0.03 && sy < vfBot - S * 0.03) {
          ctx.beginPath();
          ctx.roundRect(sx - sub / 2, sy - sub / 2, sub, sub, sub * 0.14);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // Minimal floating top pills (mode on right, optional caption on left)
  const pillH = S * 0.05;
  const topY = vfTop + S * 0.018;
  if (caption.enabled) {
    drawGlassBadge(ctx, margin + S * 0.032, topY, pillH, caption.text, ink, hairline, {
      alpha: glassA * 0.85,
      maxWidth: W * 0.5,
    });
  }
  if (mode.enabled) {
    const mFont = `600 ${Math.max(6, pillH * 0.5)}px ${MONO_FONT}`;
    const clipped = ellipsisText(ctx, mode.text, mFont, W * 0.28);
    ctx.save();
    ctx.font = mFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const mW = Math.max(pillH * 1.6, tw + pillH * 0.84);
    drawGlassBadge(ctx, W - margin - S * 0.032 - mW, topY, pillH, clipped, ink, hairline, {
      alpha: glassA * 0.85,
    });
  }

  // Recessed translucent dark-glass OVF LED readout strip at bottom
  drawGlassPanel(ctx, margin, botY, W - margin * 2, botH, S * 0.016, {
    tint: '#060a08',
    alpha: Math.min(0.9, glassA * 1.15),
    rimColor: accent,
    rimAlpha: 0.42,
    sheen: 0.12,
    borderWidth: hairline * 0.9,
  });

  const ledFs = Math.max(7, botH * 0.34);
  const ledFont = `700 ${ledFs}px ${MONO_FONT}`;
  const midY = botY + botH * 0.54;
  const padX = margin + botH * 0.34;
  const showScale = showEvScale && !isPortrait && W > S * 1.1;

  // Focus-lock green confirmation dot on far left
  const dotR = botH * 0.12;
  ctx.save();
  ctx.fillStyle = hexToRgba(accent, 0.34);
  ctx.beginPath();
  ctx.arc(padX + dotR, midY, dotR * 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = hexToRgba(accent, 0.96);
  ctx.beginPath();
  ctx.arc(padX + dotR, midY, dotR, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  let lx = padX + dotR * 2 + S * 0.022;
  const leftLimit = showScale ? W * 0.36 : W * 0.58;
  if (shutter.enabled) {
    const label = ellipsisText(ctx, shutter.text, ledFont, Math.max(20, (leftLimit - lx) * 0.58));
    drawGlassText(ctx, label, lx, midY, { font: ledFont, color: accent, alpha: 0.95, shadowBlur: 4 });
    ctx.save();
    ctx.font = ledFont;
    lx += ctx.measureText(label).width + S * 0.026;
    ctx.restore();
  }
  if (aperture.enabled && lx < leftLimit) {
    drawGlassText(ctx, aperture.text, lx, midY, {
      font: ledFont,
      color: accent,
      alpha: 0.95,
      shadowBlur: 4,
      maxWidth: Math.max(18, leftLimit - lx),
    });
  }

  if (showScale) {
    drawExposureScale(ctx, W / 2, botY + botH * 0.58, Math.min(W * 0.24, S * 0.31), botH * 0.21, ink, accent, hairline, evOffset);
  }

  let rx = W - padX;
  if (counter.enabled) {
    const cLabel = ellipsisText(ctx, counter.text, ledFont, W * 0.16);
    drawGlassText(ctx, cLabel, rx, midY, { font: ledFont, color: ink, alpha: 0.88, align: 'right', shadowBlur: 3 });
    ctx.save();
    ctx.font = ledFont;
    rx -= ctx.measureText(cLabel).width + S * 0.024;
    ctx.restore();
  }
  if (iso.enabled) {
    drawGlassText(ctx, iso.text, rx, midY, {
      font: ledFont,
      color: accent,
      alpha: 0.94,
      align: 'right',
      shadowBlur: 4,
      maxWidth: showScale ? W * 0.2 : W * 0.28,
    });
  }
};

// ============================================================================
// 3. 35mm Film Strip (35mm 胶片过片)
// ============================================================================
export const drawFilm35mmFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(FILM_35MM_GLASS, layer), 0.92);
  const showSprockets = resolveFrameToggle(layer, 'sprockets', true);
  const showEdgeMarks = resolveFrameToggle(layer, 'edgeMarks', true);
  const borderMul = resolveFrameParam(layer, 'borderWidth', 100, 70, 135) / 100;

  const filmStock = resolveFrameField(layer, 'filmStock', '400 · 35MM', true);
  const counter = resolveFrameField(layer, 'counter', '24A', true);
  const date = resolveFrameField(layer, 'date', "'26 11 20", true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  const rebate = S * 0.105 * borderMul;
  const sideGate = S * 0.022;

  if (!isPortrait) {
    const winX = sideGate;
    const winY = rebate;
    const winW = Math.max(1, W - sideGate * 2);
    const winH = Math.max(1, H - rebate * 2);
    const holeW = S * 0.044;
    const holeH = Math.min(rebate * 0.52, S * 0.05 * Math.min(1.15, borderMul));
    const holeR = S * 0.01;
    const pitch = S * 0.095;
    const count = Math.max(4, Math.floor((W - S * 0.06) / pitch));
    const startX = (W - (count - 1) * pitch - holeW) / 2;

    // Translucent smoked-glass film strip with toggleable transparent punched sprocket holes
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.roundRect(winX, winY, winW, winH, S * 0.01);
    if (showSprockets) {
      for (let i = 0; i < count; i++) {
        const hx = startX + i * pitch;
        ctx.roundRect(hx, rebate * 0.18, holeW, holeH, holeR);
        ctx.roundRect(hx, H - rebate * 0.18 - holeH, holeW, holeH, holeR);
      }
    }
    const filmGrad = ctx.createLinearGradient(0, 0, W, H);
    filmGrad.addColorStop(0, hexToRgba('#120e0b', Math.min(0.94, glassA * 1.12)));
    filmGrad.addColorStop(0.5, hexToRgba('#191410', glassA));
    filmGrad.addColorStop(1, hexToRgba('#100c09', Math.min(0.94, glassA * 1.1)));
    ctx.fillStyle = filmGrad;
    ctx.fill('evenodd');

    // Subtle glass specular reflection across rebates
    const sheen = ctx.createLinearGradient(0, 0, W, H);
    sheen.addColorStop(0, hexToRgba(ink, 0.12));
    sheen.addColorStop(0.5, hexToRgba(ink, 0.02));
    sheen.addColorStop(1, hexToRgba(ink, 0.1));
    ctx.fillStyle = sheen;
    ctx.fill('evenodd');

    // Crisp rim around sprockets & film gate
    ctx.strokeStyle = hexToRgba(ink, 0.28);
    ctx.lineWidth = hairline * 0.85;
    ctx.beginPath();
    ctx.roundRect(winX, winY, winW, winH, S * 0.01);
    if (showSprockets) {
      for (let i = 0; i < count; i++) {
        const hx = startX + i * pitch;
        ctx.roundRect(hx, rebate * 0.18, holeW, holeH, holeR);
        ctx.roundRect(hx, H - rebate * 0.18 - holeH, holeW, holeH, holeR);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Glowing amber edge-imprint markings between sprockets and gate
    const edgeFs = Math.max(6, rebate * 0.22);
    const edgeFont = `700 ${edgeFs}px ${MONO_FONT}`;
    const topMarkY = showSprockets ? rebate * 0.83 : rebate * 0.52;
    const botMarkY = showSprockets ? H - rebate * 0.83 : H - rebate * 0.52;

    if (showEdgeMarks) {
      if (filmStock.enabled) {
        drawGlassText(ctx, filmStock.text, winX + S * 0.014, topMarkY, {
          font: edgeFont,
          color: ink,
          alpha: 0.9,
          shadowBlur: 3,
          maxWidth: winW * 0.42,
        });
      }
      if (counter.enabled) {
        drawGlassText(ctx, `◀ ${counter.text}`, W / 2, topMarkY, {
          font: edgeFont,
          color: accent,
          alpha: 0.94,
          align: 'center',
          shadowBlur: 3,
          maxWidth: winW * 0.24,
        });
        drawGlassText(ctx, `${counter.text} ▶`, W - winX - S * 0.014, topMarkY, {
          font: edgeFont,
          color: ink,
          alpha: 0.82,
          align: 'right',
          shadowBlur: 3,
          maxWidth: winW * 0.24,
        });
      }

      if (caption.enabled) {
        drawGlassText(ctx, caption.text, winX + S * 0.014, botMarkY, {
          font: `600 ${edgeFs}px ${MONO_FONT}`,
          color: ink,
          alpha: 0.88,
          shadowBlur: 3,
          maxWidth: winW * 0.6,
        });
      } else if (filmStock.enabled) {
        drawGlassText(ctx, `DX · ${filmStock.text}`, winX + S * 0.014, botMarkY, {
          font: edgeFont,
          color: ink,
          alpha: 0.65,
          shadowBlur: 2,
          maxWidth: winW * 0.45,
        });
      }
      drawGlassText(ctx, 'SAFE · FRAME', W - winX - S * 0.014, botMarkY, {
        font: edgeFont,
        color: accent,
        alpha: 0.72,
        align: 'right',
        shadowBlur: 2,
      });
    }

    // Classic glowing quartz date-back imprint inside bottom-right of image gate
    if (date.enabled) {
      drawGlassText(ctx, date.text, winX + winW - S * 0.032, winY + winH - S * 0.036, {
        font: `700 ${Math.max(8, S * 0.032)}px ${MONO_FONT}`,
        color: accent,
        alpha: 0.92,
        align: 'right',
        shadowBlur: 7,
        maxWidth: winW * 0.46,
      });
    }
  } else {
    // Portrait orientation: vertical 35mm strip with sprocket rails on left & right
    const winX = rebate;
    const winY = sideGate;
    const winW = Math.max(1, W - rebate * 2);
    const winH = Math.max(1, H - sideGate * 2);
    const holeW = Math.min(rebate * 0.52, S * 0.05 * Math.min(1.15, borderMul));
    const holeH = S * 0.044;
    const holeR = S * 0.01;
    const pitch = S * 0.095;
    const count = Math.max(4, Math.floor((H - S * 0.06) / pitch));
    const startY = (H - (count - 1) * pitch - holeH) / 2;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.roundRect(winX, winY, winW, winH, S * 0.01);
    if (showSprockets) {
      for (let i = 0; i < count; i++) {
        const hy = startY + i * pitch;
        ctx.roundRect(rebate * 0.18, hy, holeW, holeH, holeR);
        ctx.roundRect(W - rebate * 0.18 - holeW, hy, holeW, holeH, holeR);
      }
    }
    ctx.fillStyle = hexToRgba('#14100d', glassA);
    ctx.fill('evenodd');

    ctx.strokeStyle = hexToRgba(ink, 0.28);
    ctx.lineWidth = hairline * 0.85;
    ctx.beginPath();
    ctx.roundRect(winX, winY, winW, winH, S * 0.01);
    if (showSprockets) {
      for (let i = 0; i < count; i++) {
        const hy = startY + i * pitch;
        ctx.roundRect(rebate * 0.18, hy, holeW, holeH, holeR);
        ctx.roundRect(W - rebate * 0.18 - holeW, hy, holeW, holeH, holeR);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Rotated film edge imprints along left & right vertical rails
    const edgeFs = Math.max(6, rebate * 0.22);
    const edgeFont = `700 ${edgeFs}px ${MONO_FONT}`;
    const railPos = showSprockets ? rebate * 0.83 : rebate * 0.52;
    if (showEdgeMarks) {
      if (filmStock.enabled) {
        ctx.save();
        ctx.translate(railPos, H * 0.3);
        ctx.rotate(-Math.PI / 2);
        drawGlassText(ctx, filmStock.text, 0, 0, { font: edgeFont, color: ink, alpha: 0.88, align: 'center', shadowBlur: 2 });
        ctx.restore();
      }
      if (counter.enabled) {
        ctx.save();
        ctx.translate(W - railPos, H * 0.5);
        ctx.rotate(Math.PI / 2);
        drawGlassText(ctx, `◀ ${counter.text}`, 0, 0, { font: edgeFont, color: accent, alpha: 0.94, align: 'center', shadowBlur: 3 });
        ctx.restore();
      }
      if (caption.enabled) {
        ctx.save();
        ctx.translate(railPos, H * 0.72);
        ctx.rotate(-Math.PI / 2);
        drawGlassText(ctx, caption.text, 0, 0, { font: edgeFont, color: ink, alpha: 0.85, align: 'center', shadowBlur: 2, maxWidth: H * 0.38 });
        ctx.restore();
      }
    }
    if (date.enabled) {
      drawGlassText(ctx, date.text, winX + winW - S * 0.026, winY + winH - S * 0.036, {
        font: `700 ${Math.max(8, S * 0.032)}px ${MONO_FONT}`,
        color: accent,
        alpha: 0.92,
        align: 'right',
        shadowBlur: 7,
        maxWidth: winW * 0.7,
      });
    }
  }
};

// ============================================================================
// 4. Street Compact (街拍便携机)
// ============================================================================
export const drawStreetCompactFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(STREET_COMPACT_GLASS, layer), 0.84);
  const showSnapScale = resolveFrameToggle(layer, 'snapScale', true);
  const showHorizon = resolveFrameToggle(layer, 'horizon', true);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const snapStop = Math.round(resolveFrameParam(layer, 'snapStop', 3, 1, 5));
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 74, 5, 100);
  const margin = S * 0.032;

  const mode = resolveFrameField(layer, 'mode', 'SNAP 2.5m', true);
  const lens = resolveFrameField(layer, 'lens', '28mm', true);
  const tag = resolveFrameField(layer, 'tag', 'POSITIVE', true);
  const shutter = resolveFrameField(layer, 'shutter', '1/400', true);
  const aperture = resolveFrameField(layer, 'aperture', 'F4.0', true);
  const iso = resolveFrameField(layer, 'iso', 'ISO 800', true);

  // Subtle corner optical framing marks
  if (showBrackets) {
    drawCornerBrackets(ctx, W, H, margin, S * 0.036, hairline * 1.0, ink, 0.62, S * 0.008);
  }

  // Top-left: SNAP focus + focal length badges
  const padX = margin + S * 0.028;
  const topY = margin + S * 0.024;
  const pillH = S * 0.054;
  let lx = padX;
  if (mode.enabled) {
    lx += drawGlassBadge(ctx, lx, topY, pillH, mode.text, ink, hairline, {
      tint: accent,
      alpha: Math.max(0.2, glassA * 0.85),
      textColor: accent,
      active: true,
      maxWidth: W * 0.32,
    }) + S * 0.012;
  }
  if (lens.enabled) {
    drawGlassBadge(ctx, lx, topY, pillH, lens.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.22,
    });
  }

  // Top-right: film-recipe tone badge + battery
  const batH = pillH * 0.42;
  const batW = batH * 1.9;
  const batX = W - padX - batW;
  drawBatteryIcon(ctx, batX, topY + (pillH - batH) / 2, batW, batH, batteryLevel / 100, ink, hairline * 0.9);
  if (tag.enabled) {
    const tFont = `600 ${Math.max(6, pillH * 0.48)}px ${UI_FONT}`;
    const maxTw = W * 0.28;
    const clipped = ellipsisText(ctx, tag.text, tFont, maxTw - pillH * 0.84);
    ctx.save();
    ctx.font = tFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const tW = Math.max(pillH * 1.5, tw + pillH * 0.84);
    drawGlassBadge(ctx, batX - S * 0.014 - tW, topY, pillH, clipped, ink, hairline, { alpha: glassA });
  }

  // Left vertical frosted-glass Snap-Focus distance scale rail
  if (showSnapScale) {
    const scaleW = S * 0.068;
    const scaleH = Math.min(H * 0.44, S * 0.34);
    const scaleX = padX;
    const scaleY = (H - scaleH) / 2;
    drawGlassPanel(ctx, scaleX, scaleY, scaleW, scaleH, S * 0.018, {
      tint: '#0c1016',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.34,
      sheen: 0.14,
      borderWidth: hairline * 0.8,
    });
    const stops = ['∞', '5m', '2.5', '1.5', '0.7'];
    const activeIdx = Math.max(0, Math.min(stops.length - 1, stops.length - snapStop));
    stops.forEach((st, idx) => {
      const sy = scaleY + scaleH * ((idx + 0.5) / stops.length);
      const active = idx === activeIdx;
      if (active) {
        drawGlassPanel(ctx, scaleX + S * 0.006, sy - scaleH * 0.085, scaleW - S * 0.012, scaleH * 0.17, S * 0.008, {
          tint: accent,
          alpha: 0.26,
          rimColor: accent,
          rimAlpha: 0.76,
          sheen: 0.12,
          borderWidth: hairline * 0.8,
        });
      }
      drawGlassText(ctx, st, scaleX + scaleW / 2, sy, {
        font: `${active ? 700 : 500} ${Math.max(5.5, scaleW * 0.26)}px ${MONO_FONT}`,
        color: active ? accent : ink,
        alpha: active ? 0.98 : 0.65,
        align: 'center',
        shadowBlur: 1.5,
      });
    });
  }

  // Movable minimal hollow focus bracket
  const focus = resolveFocusPosition(STREET_COMPACT_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.054, S * 0.054, S * 0.016, hairline * 1.05, ink, 0.74);
  }

  // Bottom compact translucent street exposure capsule + spirit level
  const botH = S * 0.066;
  const botW = Math.min(W - padX * 2, S * (isPortrait ? 0.82 : 0.78));
  const botX = (W - botW) / 2;
  const botY = H - margin - S * 0.022 - botH;
  drawGlassPill(ctx, botX, botY, botW, botH, {
    tint: '#0c0f16',
    alpha: Math.min(0.86, glassA * 1.08),
    rimColor: ink,
    rimAlpha: 0.4,
    sheen: 0.15,
    borderWidth: hairline * 0.9,
  });

  const midY = botY + botH / 2;
  const fs = Math.max(6.5, botH * 0.36);
  const font = `600 ${fs}px ${MONO_FONT}`;
  const innerPad = botH * 0.52;
  let bx = botX + innerPad;
  if (shutter.enabled) {
    const label = ellipsisText(ctx, shutter.text, font, botW * 0.24);
    drawGlassText(ctx, label, bx, midY, { font, color: ink, alpha: 0.95, shadowBlur: 2 });
    ctx.save();
    ctx.font = font;
    bx += ctx.measureText(label).width + S * 0.024;
    ctx.restore();
  }
  if (aperture.enabled) {
    drawGlassText(ctx, aperture.text, bx, midY, {
      font,
      color: accent,
      alpha: 0.95,
      shadowBlur: 2,
      maxWidth: botW * 0.2,
    });
  }

  // Mini centered spirit level ticks inside bottom bar (landscape)
  if (showHorizon && !isPortrait && botW > S * 0.58) {
    drawHorizonLevel(ctx, W / 2, midY, S * 0.064, S * 0.016, 0, ink, accent, hairline * 0.9, 0.65);
  }

  if (iso.enabled) {
    drawGlassText(ctx, iso.text, botX + botW - innerPad, midY, {
      font,
      color: ink,
      alpha: 0.92,
      align: 'right',
      shadowBlur: 2,
      maxWidth: botW * 0.28,
    });
  }
};

// ============================================================================
// 5. Retro Y2K Digicam (复古卡片数码)
// ============================================================================
export const drawDigicamY2KFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(DIGICAM_Y2K_GLASS, layer), 0.84);
  const showFlash = resolveFrameToggle(layer, 'flashIcon', true);
  const showZoomBar = resolveFrameToggle(layer, 'zoomBar', true);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const zoomStep = Math.round(resolveFrameParam(layer, 'zoomStep', 4, 1, 6));
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 76, 5, 100);
  const margin = S * 0.032;

  const mode = resolveFrameField(layer, 'mode', 'AUTO', true);
  const quality = resolveFrameField(layer, 'quality', '6M · FINE', true);
  const counter = resolveFrameField(layer, 'counter', '[128]', true);
  const date = resolveFrameField(layer, 'date', '2026/11/20 21:40', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  if (showBrackets) {
    drawCornerBrackets(ctx, W, H, margin, S * 0.048, hairline * 1.1, ink, 0.64, S * 0.008);
  }

  const padX = margin + S * 0.03;
  const topY = margin + S * 0.026;
  const pillH = S * 0.056;

  // Top-left: AUTO badge + optional flash lightning pill + quality badge
  let lx = padX;
  if (mode.enabled) {
    lx += drawGlassBadge(ctx, lx, topY, pillH, mode.text, ink, hairline, {
      tint: accent,
      alpha: Math.max(0.22, glassA * 0.85),
      textColor: accent,
      active: true,
      maxWidth: W * 0.24,
    }) + S * 0.012;
  }

  // Compact flash lightning bolt icon pill
  if (showFlash) {
    const flashW = pillH * 0.92;
    drawGlassPanel(ctx, lx, topY, flashW, pillH, pillH / 2, {
      tint: '#0c1216',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    ctx.save();
    ctx.fillStyle = hexToRgba('#ffd60a', 0.94);
    const fx = lx + flashW / 2;
    const fy = topY + pillH / 2;
    const fh = pillH * 0.34;
    ctx.beginPath();
    ctx.moveTo(fx + fh * 0.12, fy - fh);
    ctx.lineTo(fx - fh * 0.45, fy + fh * 0.08);
    ctx.lineTo(fx + fh * 0.02, fy + fh * 0.08);
    ctx.lineTo(fx - fh * 0.14, fy + fh);
    ctx.lineTo(fx + fh * 0.45, fy - fh * 0.08);
    ctx.lineTo(fx - fh * 0.02, fy - fh * 0.08);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    lx += flashW + S * 0.012;
  }

  if (quality.enabled && !isPortrait) {
    drawGlassBadge(ctx, lx, topY, pillH, quality.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.28,
    });
  }

  // Top-right: shots counter + battery icon
  const batH = pillH * 0.44;
  const batW = batH * 1.95;
  const batX = W - padX - batW;
  drawBatteryIcon(ctx, batX, topY + (pillH - batH) / 2, batW, batH, batteryLevel / 100, accent, hairline * 0.95);
  if (counter.enabled) {
    const cFont = `700 ${Math.max(6.5, pillH * 0.46)}px ${MONO_FONT}`;
    const clipped = ellipsisText(ctx, counter.text, cFont, W * 0.24);
    ctx.save();
    ctx.font = cFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const cW = Math.max(pillH * 1.5, tw + pillH * 0.75);
    drawGlassBadge(ctx, batX - S * 0.014 - cW, topY, pillH, clipped, ink, hairline, { alpha: glassA });
  }

  // Movable classic green CCD multi-zone hollow AF bracket
  const focus = resolveFocusPosition(DIGICAM_Y2K_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.072, S * 0.056, S * 0.022, hairline * 1.25, accent, 0.84);
  }

  // Bottom-left: toggleable stepped digital zoom capsule W [■■■■□□] T
  const botH = S * 0.052;
  const botY = H - margin - S * 0.026 - botH;
  if (showZoomBar) {
    const zoomW = Math.min(W * 0.34, S * 0.27);
    drawGlassPill(ctx, padX, botY, zoomW, botH, {
      tint: '#0b1214',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    const zMidY = botY + botH / 2;
    const zFs = Math.max(6, botH * 0.42);
    drawGlassText(ctx, 'W', padX + botH * 0.42, zMidY, { font: `700 ${zFs}px ${MONO_FONT}`, color: ink, alpha: 0.88, align: 'center', shadowBlur: 1.5 });
    drawGlassText(ctx, 'T', padX + zoomW - botH * 0.42, zMidY, { font: `700 ${zFs}px ${MONO_FONT}`, color: ink, alpha: 0.88, align: 'center', shadowBlur: 1.5 });

    const segL = padX + botH * 0.82;
    const segR = padX + zoomW - botH * 0.82;
    const segCount = 6;
    const segGap = Math.max(1.2, (segR - segL) * 0.05);
    const segW = (segR - segL - segGap * (segCount - 1)) / segCount;
    const segH = botH * 0.36;
    if (segW > 1.5) {
      ctx.save();
      for (let i = 0; i < segCount; i++) {
        ctx.fillStyle = i < zoomStep ? hexToRgba(accent, 0.92) : hexToRgba(ink, 0.22);
        ctx.beginPath();
        ctx.roundRect(segL + i * (segW + segGap), zMidY - segH / 2, segW, segH, segH * 0.25);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Optional caption badge above zoom bar (or at bottom-left when zoom bar is hidden)
  if (caption.enabled) {
    drawGlassBadge(ctx, padX, showZoomBar ? botY - botH - S * 0.012 : botY, botH * 0.92, caption.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.46,
    });
  }

  // Bottom-right: iconic warm amber-gold CCD timestamp
  if (date.enabled) {
    drawGlassText(ctx, date.text, W - padX, botY + botH * 0.56, {
      font: `700 ${Math.max(7.5, S * 0.031)}px ${MONO_FONT}`,
      color: '#ffb340',
      alpha: 0.94,
      align: 'right',
      shadowBlur: 6,
      maxWidth: W * (isPortrait ? 0.54 : 0.5),
    });
  }
};

// ============================================================================
// 6. Live Broadcast Camera (直播导播机位)
// ============================================================================
export const drawBroadcastLiveFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(BROADCAST_LIVE_GLASS, layer), 0.86);
  const showSafeGuides = resolveFrameToggle(layer, 'safeGuides', true);
  const showAudio = resolveFrameToggle(layer, 'audioMeter', true);
  const showSignal = resolveFrameToggle(layer, 'signal', true);
  const audioLevel = resolveFrameParam(layer, 'audioLevel', 72, 0, 100);
  const margin = S * 0.03;

  const rec = resolveFrameField(layer, 'rec', 'LIVE', true);
  const tag = resolveFrameField(layer, 'tag', 'CAM A · PGM', true);
  const quality = resolveFrameField(layer, 'quality', '1080P · 60', true);
  const bottomLeft = resolveFrameField(layer, 'bottomLeft', 'VRCPA LIVE STUDIO', true);
  const caption = resolveFrameField(layer, 'caption', 'ON AIR · STEREO', true);

  // Authentic dual broadcast safe-area guides (action-safe + title-safe corner ticks)
  if (showSafeGuides) {
    drawRoundedBrackets(ctx, margin, margin, W - margin * 2, H - margin * 2, S * 0.044, S * 0.008, hairline * 1.0, ink, 0.54);
    const innerM = margin + S * 0.022;
    drawRoundedBrackets(ctx, innerM, innerM, W - innerM * 2, H - innerM * 2, S * 0.022, S * 0.004, hairline * 0.75, ink, 0.28);
  }

  const padX = margin + S * 0.034;
  const topY = margin + S * 0.032;
  const pillH = S * 0.056;

  // Top-left: vibrant LIVE tally glass pill + camera PGM badge
  let lx = padX;
  if (rec.enabled) {
    lx += drawRecPill(ctx, lx, topY, pillH, rec.text, accent, ink, hairline) + S * 0.014;
  }
  if (tag.enabled && (!isPortrait || W > S * 0.78)) {
    drawGlassBadge(ctx, lx, topY + pillH * 0.06, pillH * 0.88, tag.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.34,
    });
  }

  // Top-right: stream quality pill + optional wireless bitrate signal bars
  const sigW = S * 0.038;
  const sigH = pillH * 0.44;
  const sigX = W - padX - sigW;
  if (showSignal) {
    drawSignalBars(ctx, sigX, topY + (pillH - sigH) / 2, sigW, sigH, 4, 4, ink, accent);
  }
  if (quality.enabled && !isPortrait) {
    const qFont = `600 ${Math.max(6, pillH * 0.48)}px ${MONO_FONT}`;
    const clipped = ellipsisText(ctx, quality.text, qFont, W * 0.28);
    ctx.save();
    ctx.font = qFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const qW = Math.max(pillH * 1.6, tw + pillH * 0.84);
    const qRight = showSignal ? sigX - S * 0.016 : W - padX;
    drawGlassBadge(ctx, qRight - qW, topY, pillH, clipped, ink, hairline, { alpha: glassA });
  }

  // Optional movable broadcast center-clear reticle
  const focus = resolveFocusPosition(BROADCAST_LIVE_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.058, S * 0.044, S * 0.018, hairline * 1.05, accent, 0.75);
  }

  // Bottom-right: toggleable frosted glass dual-channel VU meter capsule
  const vuBoxW = S * 0.165;
  const vuBoxH = S * 0.06;
  const botBaseY = H - margin - S * 0.03;
  const vuBoxX = W - padX - vuBoxW;
  const vuBoxY = botBaseY - vuBoxH;
  if (showAudio) {
    drawGlassPill(ctx, vuBoxX, vuBoxY, vuBoxW, vuBoxH, {
      tint: '#0c0f16',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    drawAudioBars(ctx, vuBoxX + vuBoxH * 0.34, vuBoxY + vuBoxH * 0.28, vuBoxW - vuBoxH * 0.68, vuBoxH * 0.44, ink, accent, audioLevel);
  }

  // Bottom-left: frosted-glass lower-third chyron card with colored vertical accent bar
  if (bottomLeft.enabled || caption.enabled) {
    const twoLines = bottomLeft.enabled && caption.enabled;
    const cardH = twoLines ? S * 0.098 : S * 0.062;
    const cardY = botBaseY - cardH;
    const maxCardW = Math.max(S * 0.24, (showAudio ? vuBoxX - S * 0.024 : W - padX) - padX);

    const titleFs = Math.max(7, S * 0.026);
    const subFs = Math.max(6, S * 0.019);
    const titleFont = `700 ${titleFs}px ${UI_FONT}`;
    const subFont = `500 ${subFs}px ${MONO_FONT}`;

    const padL = S * 0.036;
    const padR = S * 0.032;
    const maxTextW = Math.max(24, maxCardW - padL - padR);
    const titleStr = bottomLeft.enabled ? ellipsisText(ctx, bottomLeft.text, titleFont, maxTextW) : '';
    const subStr = caption.enabled ? ellipsisText(ctx, caption.text, subFont, maxTextW) : '';

    ctx.save();
    ctx.font = titleFont;
    const tw1 = titleStr ? ctx.measureText(titleStr).width : 0;
    ctx.font = subFont;
    const tw2 = subStr ? ctx.measureText(subStr).width : 0;
    ctx.restore();

    const cardW = Math.min(maxCardW, Math.max(S * 0.22, Math.max(tw1, tw2) + padL + padR));
    drawGlassPanel(ctx, padX, cardY, cardW, cardH, S * 0.018, {
      tint: '#0a0e16',
      alpha: Math.min(0.88, glassA * 1.12),
      rimColor: ink,
      rimAlpha: 0.42,
      sheen: 0.16,
      borderWidth: hairline * 0.9,
    });

    // Vertical luminous broadcast accent bar on left edge of lower-third card
    const barW = Math.max(2.2, S * 0.0085);
    const barPadY = cardH * 0.2;
    ctx.save();
    ctx.fillStyle = hexToRgba(accent, 0.95);
    ctx.beginPath();
    ctx.roundRect(padX + S * 0.014, cardY + barPadY, barW, cardH - barPadY * 2, barW / 2);
    ctx.fill();
    ctx.restore();

    if (twoLines) {
      drawGlassText(ctx, titleStr, padX + padL, cardY + cardH * 0.36, {
        font: titleFont,
        color: ink,
        alpha: 0.96,
        shadowBlur: 2,
      });
      drawGlassText(ctx, subStr, padX + padL, cardY + cardH * 0.72, {
        font: subFont,
        color: ink,
        alpha: 0.78,
        shadowBlur: 2,
      });
    } else if (titleStr) {
      drawGlassText(ctx, titleStr, padX + padL, cardY + cardH / 2, {
        font: titleFont,
        color: ink,
        alpha: 0.96,
        shadowBlur: 2,
      });
    } else if (subStr) {
      drawGlassText(ctx, subStr, padX + padL, cardY + cardH / 2, {
        font: subFont,
        color: ink,
        alpha: 0.88,
        shadowBlur: 2,
      });
    }
  }
};
