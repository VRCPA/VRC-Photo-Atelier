/**
 * Translucent Action Camera, 360° Cam, Pocket Gimbal, Aerial Drone, and POV Dashcam frames.
 * Original VRCPA procedural HUD artwork with frosted optical-glass surfaces,
 * adaptive landscape/portrait layouts, guaranteed center clearance, and full FrameConfig support.
 */
import type { FrameRenderer } from './primitives';
import {
  MONO_FONT,
  UI_FONT,
  drawAudioBars,
  drawBatteryIcon,
  drawCircularFocusRing,
  drawCircularGauge,
  drawDynamicCompassTape,
  drawGForceMeter,
  drawGlassBadge,
  drawGlassPanel,
  drawGlassPill,
  drawGlassText,
  drawHorizonLevel,
  drawOpenFocusReticle,
  drawRecPill,
  drawRoundedBrackets,
  drawSdCardIcon,
  drawSignalBars,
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

const TELEMETRY_CURVES: ReadonlyArray<readonly number[]> = [
  [0.22, 0.34, 0.28, 0.52, 0.68, 0.6, 0.84, 0.74, 0.92, 0.82],
  [0.32, 0.74, 0.44, 0.86, 0.38, 0.78, 0.48, 0.9, 0.55, 0.72],
  [0.16, 0.2, 0.28, 0.44, 0.72, 0.94, 0.9, 0.86, 0.78, 0.66],
  [0.88, 0.82, 0.76, 0.62, 0.68, 0.48, 0.42, 0.34, 0.26, 0.22],
  [0.54, 0.58, 0.52, 0.6, 0.56, 0.54, 0.62, 0.58, 0.55, 0.57],
];

export const ACTION_CAM_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.16,
  maxX: 0.84,
  minY: 0.22,
  maxY: 0.78,
};
export const ACTION_CAM_GLASS: FrameGlassSchema = {
  defaultOpacity: 32,
  labelKey: 'layers.frameGlassOpacity',
};

export const ACTION_TELEMETRY_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.46,
  defaultVisible: false,
  minX: 0.18,
  maxX: 0.82,
  minY: 0.2,
  maxY: 0.72,
};
export const ACTION_TELEMETRY_GLASS: FrameGlassSchema = {
  defaultOpacity: 34,
  labelKey: 'layers.frameGlassOpacity',
};

export const ACTION_360_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.16,
  maxX: 0.84,
  minY: 0.22,
  maxY: 0.78,
};
export const ACTION_360_GLASS: FrameGlassSchema = {
  defaultOpacity: 32,
  labelKey: 'layers.frameGlassOpacity',
};

export const POCKET_GIMBAL_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.48,
  minX: 0.16,
  maxX: 0.8,
  minY: 0.22,
  maxY: 0.78,
};
export const POCKET_GIMBAL_GLASS: FrameGlassSchema = {
  defaultOpacity: 32,
  labelKey: 'layers.frameGlassOpacity',
};

export const FPV_DRONE_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  minX: 0.18,
  maxX: 0.82,
  minY: 0.22,
  maxY: 0.78,
};
export const FPV_DRONE_GLASS: FrameGlassSchema = {
  defaultOpacity: 30,
  labelKey: 'layers.frameGlassOpacity',
};

export const DASH_BODY_FOCUS: FrameFocusSchema = {
  defaultX: 0.5,
  defaultY: 0.5,
  defaultVisible: false,
  minX: 0.16,
  maxX: 0.84,
  minY: 0.22,
  maxY: 0.78,
};
export const DASH_BODY_GLASS: FrameGlassSchema = {
  defaultOpacity: 34,
  labelKey: 'layers.frameGlassOpacity',
};

// ============================================================================
// 1. Action Cam (运动相机)
// ============================================================================
export const drawActionCamFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(ACTION_CAM_GLASS, layer), 0.84);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showHorizon = resolveFrameToggle(layer, 'horizon', true);
  const showBattery = resolveFrameToggle(layer, 'battery', true);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 88, 5, 100);
  const tiltDeg = resolveFrameParam(layer, 'tilt', -5, -25, 25);
  const hudScale = resolveFrameParam(layer, 'hudScale', 100, 80, 125) / 100;
  const margin = S * 0.03;

  const quality = resolveFrameField(layer, 'quality', '4K · 60', true);
  const fov = resolveFrameField(layer, 'fov', 'WIDE', true);
  const stabilizer = resolveFrameField(layer, 'stabilizer', 'FLOW', true);
  const timer = resolveFrameField(layer, 'timer', '00:24', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  // Outer curved wide-lens glass rim
  if (showBrackets) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(margin * 0.5, margin * 0.5, W - margin, H - margin, S * 0.048);
    const rimGrad = ctx.createLinearGradient(0, 0, W, H);
    rimGrad.addColorStop(0, hexToRgba(ink, 0.36));
    rimGrad.addColorStop(0.5, hexToRgba(accent, 0.18));
    rimGrad.addColorStop(1, hexToRgba(ink, 0.32));
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = hairline * 1.05;
    ctx.stroke();
    ctx.restore();

    // Rugged rounded action-cam perimeter brackets
    const brkInset = margin + S * 0.012;
    drawRoundedBrackets(
      ctx,
      brkInset,
      brkInset,
      W - brkInset * 2,
      H - brkInset * 2,
      S * 0.056,
      S * 0.022,
      hairline * 1.45,
      ink,
      0.76,
    );
  }

  // Top HUD pills
  const pillH = S * 0.062 * hudScale;
  const topY = margin + S * 0.034;
  const padX = margin + S * 0.038;

  // Top-left: SD card + REC / remaining timer glass pill
  if (timer.enabled) {
    const timerFs = Math.max(6.5, pillH * 0.45);
    const timerFont = `600 ${timerFs}px ${MONO_FONT}`;
    const maxTw = W * 0.28;
    const clipped = ellipsisText(ctx, timer.text, timerFont, maxTw);
    ctx.save();
    ctx.font = timerFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const sdW = pillH * 0.4;
    const sdH = pillH * 0.52;
    const w = pillH * 0.8 + sdW + pillH * 0.28 + tw;
    drawGlassPill(ctx, padX, topY, w, pillH, {
      tint: '#0c1119',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.4,
      sheen: 0.15,
      borderWidth: hairline * 0.9,
    });
    drawSdCardIcon(ctx, padX + pillH * 0.36, topY + (pillH - sdH) / 2, sdW, sdH, ink, hairline * 0.85, 0.85);
    drawGlassText(ctx, clipped, padX + pillH * 0.36 + sdW + pillH * 0.24, topY + pillH / 2 + timerFs * 0.03, {
      font: timerFont,
      color: ink,
      alpha: 0.94,
      shadowBlur: 2,
    });
  }

  // Top-center: glowing wide-angle resolution / FPS capsule
  if (quality.enabled && !isPortrait) {
    const qFont = `700 ${Math.max(6.5, pillH * 0.46)}px ${UI_FONT}`;
    const maxQw = W * 0.34;
    const clipped = ellipsisText(ctx, quality.text, qFont, maxQw - pillH * 1.1);
    ctx.save();
    ctx.font = qFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const dotR = pillH * 0.14;
    const dotGap = pillH * 0.24;
    const contentW = dotR * 2 + dotGap + tw;
    const qW = Math.max(pillH * 2.2, contentW + pillH * 0.88);
    const qX = (W - qW) / 2;
    drawGlassPill(ctx, qX, topY, qW, pillH, {
      tint: '#0a0f18',
      alpha: Math.min(0.86, glassA * 1.14),
      rimColor: accent,
      rimAlpha: 0.65,
      sheen: 0.18,
      borderWidth: hairline * 0.95,
    });
    const contentStartX = W / 2 - contentW / 2;
    ctx.save();
    ctx.fillStyle = hexToRgba('#ff453a', 0.96);
    ctx.beginPath();
    ctx.arc(contentStartX + dotR, topY + pillH / 2, dotR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawGlassText(ctx, clipped, contentStartX + dotR * 2 + dotGap, topY + pillH / 2 + S * 0.001, {
      font: qFont,
      color: ink,
      alpha: 0.97,
      align: 'left',
      shadowBlur: 2,
    });
  }

  // Top-right: battery glass capsule
  if (showBattery) {
    const batH = pillH * 0.42;
    const batW = batH * 1.9;
    const batPillW = batW + pillH * 1.65;
    const batPillX = W - padX - batPillW;
    drawGlassPill(ctx, batPillX, topY, batPillW, pillH, {
      tint: '#0c1119',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    drawGlassText(ctx, `${Math.round(batteryLevel)}%`, batPillX + pillH * 0.38, topY + pillH / 2, {
      font: `600 ${Math.max(6, pillH * 0.38)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.88,
      shadowBlur: 2,
    });
    drawBatteryIcon(
      ctx,
      batPillX + batPillW - pillH * 0.34 - batW,
      topY + (pillH - batH) / 2,
      batW,
      batH,
      batteryLevel / 100,
      ink,
      hairline * 0.9,
    );
  }

  // Portrait second-row resolution pill cleanly below top bar
  if (quality.enabled && isPortrait) {
    const qH = pillH * 0.88;
    const qY = topY + pillH + S * 0.018;
    const qFont = `700 ${Math.max(6.5, qH * 0.48)}px ${UI_FONT}`;
    const clipped = ellipsisText(ctx, quality.text, qFont, W * 0.54);
    ctx.save();
    ctx.font = qFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const qW = Math.max(qH * 2.4, tw + qH * 1.15);
    const qX = (W - qW) / 2;
    drawGlassPill(ctx, qX, qY, qW, qH, {
      tint: '#0a0f18',
      alpha: glassA,
      rimColor: accent,
      rimAlpha: 0.6,
      sheen: 0.18,
      borderWidth: hairline * 0.9,
    });
    drawGlassText(ctx, clipped, W / 2, qY + qH / 2, {
      font: qFont,
      color: ink,
      alpha: 0.96,
      align: 'center',
      shadowBlur: 2,
    });
  }

  // Movable hollow action-tracking reticle
  const focus = resolveFocusPosition(ACTION_CAM_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    drawOpenFocusReticle(ctx, fx, fy, S * 0.07, S * 0.052, S * 0.022, hairline * 1.2, accent, 0.82);
  }

  // Bottom translucent action-cam control dock
  const botH = S * 0.072 * hudScale;
  const botY = H - margin - S * 0.032 - botH;

  // Bottom-left: Stabilization + mini horizon-lock pill
  let botLeftEnd = padX;
  if (stabilizer.enabled) {
    botLeftEnd += drawGlassBadge(ctx, padX, botY + (botH - pillH) / 2, pillH, stabilizer.text, ink, hairline, {
      tint: accent,
      alpha: Math.max(0.2, glassA * 0.82),
      textColor: accent,
      active: true,
      maxWidth: W * 0.28,
    }) + S * 0.014;
  }
  if (showHorizon && !isPortrait && W > S * 1.15) {
    const hlW = S * 0.095 * hudScale;
    const hlY = botY + (botH - pillH) / 2;
    drawGlassPill(ctx, botLeftEnd, hlY, hlW, pillH, {
      tint: '#0b1018',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.34,
      sheen: 0.12,
      borderWidth: hairline * 0.8,
    });
    drawHorizonLevel(
      ctx,
      botLeftEnd + hlW / 2,
      hlY + pillH / 2,
      hlW * 0.32,
      hlW * 0.08,
      (tiltDeg * Math.PI) / 180,
      ink,
      accent,
      hairline * 0.9,
      0.82,
    );
  }

  // Bottom-center: iconic glass mode selector capsule (or custom caption)
  const centerLabel = caption.enabled ? caption.text : 'ACTION · VIDEO';
  const cFont = `600 ${Math.max(6.5, botH * 0.36)}px ${UI_FONT}`;
  const maxCW = W * (isPortrait ? 0.36 : 0.34);
  const cClipped = ellipsisText(ctx, centerLabel, cFont, maxCW - botH * 0.85);
  ctx.save();
  ctx.font = cFont;
  const ctw = ctx.measureText(cClipped).width;
  ctx.restore();
  const cW = Math.min(maxCW, Math.max(botH * 2.1, ctw + botH * 0.95));
  const cX = (W - cW) / 2;
  drawGlassPill(ctx, cX, botY, cW, botH, {
    tint: '#0a0f18',
    alpha: Math.min(0.86, glassA * 1.08),
    rimColor: ink,
    rimAlpha: 0.44,
    sheen: 0.16,
    borderWidth: hairline * 0.95,
  });
  drawGlassText(ctx, cClipped, W / 2, botY + botH / 2, {
    font: cFont,
    color: caption.enabled ? ink : accent,
    alpha: 0.96,
    align: 'center',
    shadowBlur: 2,
  });

  // Bottom-right: FOV lens mode glass badge
  if (fov.enabled) {
    const fovFont = `600 ${Math.max(6.5, pillH * 0.52)}px ${UI_FONT}`;
    const maxFovW = W * 0.28;
    const clipped = ellipsisText(ctx, fov.text, fovFont, maxFovW - pillH * 0.84);
    ctx.save();
    ctx.font = fovFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const fovW = Math.max(pillH * 1.4, tw + pillH * 0.84);
    drawGlassBadge(ctx, W - padX - fovW, botY + (botH - pillH) / 2, pillH, clipped, ink, hairline, {
      alpha: glassA,
      maxWidth: maxFovW,
    });
  }
};

// ============================================================================
// 2. Action Telemetry HUD (运动遥测 HUD)
// ============================================================================
export const drawActionTelemetryFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(ACTION_TELEMETRY_GLASS, layer), 0.86);
  const showCompass = resolveFrameToggle(layer, 'compass', true);
  const showSparkline = resolveFrameToggle(layer, 'sparkline', true);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const gaugeScale = resolveFrameParam(layer, 'gaugeScale', 100, 70, 130) / 100;
  const heading = resolveFrameParam(layer, 'heading', 0, 0, 360);
  const gAngle = resolveFrameParam(layer, 'gAngle', -37, -180, 180);
  const curveIdx = Math.round(resolveFrameParam(layer, 'curveStyle', 1, 1, TELEMETRY_CURVES.length)) - 1;
  const manualGaugeFill =
    layer.frameConfig?.params?.gaugeFill !== undefined
      ? resolveFrameParam(layer, 'gaugeFill', 60, 5, 100) / 100
      : undefined;
  const margin = S * 0.032;

  const timer = resolveFrameField(layer, 'timer', '01:14', true);
  const speed = resolveFrameField(layer, 'speed', '48 KM/H', true);
  const altitude = resolveFrameField(layer, 'altitude', 'ALT 420m', true);
  const gforce = resolveFrameField(layer, 'gforce', '1.4 G', true);
  const tag = resolveFrameField(layer, 'tag', 'GPS · 120FPS', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  if (showBrackets) {
    drawRoundedBrackets(
      ctx,
      margin,
      margin,
      W - margin * 2,
      H - margin * 2,
      S * 0.052,
      S * 0.016,
      hairline * 1.25,
      ink,
      0.72,
    );
  }

  // Top-left: REC pill + telemetry FPS/GPS tag
  const topY = margin + S * 0.026;
  const padX = margin + S * 0.032;
  const recH = S * 0.058;
  let lx = padX;
  if (timer.enabled) {
    lx += drawRecPill(ctx, lx, topY, recH, timer.text, accent, ink, hairline) + S * 0.014;
  }
  if (tag.enabled && (!isPortrait || W > S * 0.82)) {
    drawGlassBadge(ctx, lx, topY + recH * 0.08, recH * 0.84, tag.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.34,
    });
  }

  // Top-right: dynamic frosted-glass compass tape + altitude pill
  const compW = Math.min(W * 0.32, S * 0.31);
  const compH = S * 0.062;
  const compX = W - padX - compW;
  if (showCompass) {
    drawDynamicCompassTape(ctx, compX, topY, compW, compH, heading, 'cardinal', ink, accent, hairline, glassA);
  }
  if (altitude.enabled) {
    const altH = S * 0.048;
    const altFont = `600 ${Math.max(6, altH * 0.5)}px ${MONO_FONT}`;
    const clipped = ellipsisText(ctx, altitude.text, altFont, compW);
    ctx.save();
    ctx.font = altFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const altW = Math.max(altH * 2.1, Math.min(compW, tw + altH * 0.84));
    const altY = showCompass ? topY + compH + S * 0.012 : topY + (recH - altH) / 2;
    drawGlassBadge(ctx, W - padX - altW, altY, altH, clipped, ink, hairline, {
      alpha: glassA,
    });
  }

  // Optional movable focus reticle (off by default)
  const focus = resolveFocusPosition(ACTION_TELEMETRY_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.06, S * 0.046, S * 0.018, hairline * 1.1, accent, 0.78);
  }

  // Bottom-left: frosted-glass circular speedometer dial
  const dialR = S * (isPortrait ? 0.112 : 0.118) * gaugeScale;
  const dialCx = padX + dialR;
  const dialCy = H - margin - S * 0.028 - dialR;
  if (speed.enabled) {
    drawCircularGauge(ctx, dialCx, dialCy, dialR, speed.text, ink, accent, hairline, glassA, manualGaugeFill);
  }

  // Bottom-right: frosted-glass circular G-force radar
  const gfR = dialR * 0.88;
  const gfCx = W - padX - gfR;
  const gfCy = H - margin - S * 0.028 - gfR;
  if (gforce.enabled) {
    drawGForceMeter(ctx, gfCx, gfCy, gfR, gforce.text, ink, accent, hairline, glassA, gAngle);
  }

  // Bottom-center: toggleable frosted elevation/pace sparkline + optional location caption
  if (!isPortrait && (showSparkline || caption.enabled)) {
    const midLeft = (speed.enabled ? dialCx + dialR : padX) + S * 0.028;
    const midRight = (gforce.enabled ? gfCx - gfR : W - padX) - S * 0.028;
    const availW = midRight - midLeft;
    if (showSparkline && availW > S * 0.24) {
      const stripW = Math.min(availW, S * 0.42);
      const stripH = S * 0.072;
      const stripX = (midLeft + midRight - stripW) / 2;
      const stripY = H - margin - S * 0.028 - stripH;
      drawGlassPanel(ctx, stripX, stripY, stripW, stripH, S * 0.022, {
        tint: '#0b1018',
        alpha: glassA,
        rimColor: ink,
        rimAlpha: 0.34,
        sheen: 0.14,
        borderWidth: hairline * 0.85,
      });

      const pad = stripH * 0.26;
      const gx0 = stripX + pad;
      const gx1 = stripX + stripW - pad;
      const gyBase = stripY + stripH - pad * 0.9;
      const gySpan = stripH * (caption.enabled ? 0.34 : 0.54);
      const pts = TELEMETRY_CURVES[Math.max(0, Math.min(TELEMETRY_CURVES.length - 1, curveIdx))];
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const px = gx0 + ((gx1 - gx0) * idx) / (pts.length - 1);
        const py = gyBase - p * gySpan;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.strokeStyle = hexToRgba(accent, 0.88);
      ctx.lineWidth = Math.max(1.1, hairline * 1.15);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.lineTo(gx1, gyBase);
      ctx.lineTo(gx0, gyBase);
      ctx.closePath();
      const areaGrad = ctx.createLinearGradient(0, gyBase - gySpan, 0, gyBase);
      areaGrad.addColorStop(0, hexToRgba(accent, 0.26));
      areaGrad.addColorStop(1, hexToRgba(accent, 0.02));
      ctx.fillStyle = areaGrad;
      ctx.fill();
      ctx.restore();

      if (caption.enabled) {
        drawGlassText(ctx, caption.text, stripX + stripW / 2, stripY + stripH * 0.3, {
          font: `600 ${Math.max(6, stripH * 0.28)}px ${UI_FONT}`,
          color: ink,
          alpha: 0.92,
          align: 'center',
          shadowBlur: 2,
          maxWidth: stripW - pad * 2,
        });
      }
    } else if (caption.enabled && availW > S * 0.14) {
      const capH = S * 0.052;
      const capFont = `600 ${Math.max(6.2, capH * 0.48)}px ${UI_FONT}`;
      const maxCw = Math.min(availW, S * 0.4);
      const clipped = ellipsisText(ctx, caption.text, capFont, maxCw - capH * 0.84);
      ctx.save();
      ctx.font = capFont;
      const tw = ctx.measureText(clipped).width;
      ctx.restore();
      const capW = Math.max(capH * 1.8, tw + capH * 0.84);
      drawGlassBadge(ctx, (midLeft + midRight - capW) / 2, H - margin - S * 0.028 - capH, capH, clipped, ink, hairline, {
        alpha: glassA,
      });
    }
  } else if (isPortrait && caption.enabled) {
    const capH = S * 0.05;
    drawGlassBadge(ctx, padX, topY + recH + S * 0.014, capH, caption.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.48,
    });
  }
};

// ============================================================================
// 3. 360° Action Cam (360° 全景运动)
// ============================================================================
export const drawAction360Frame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(ACTION_360_GLASS, layer), 0.84);
  const showCompass = resolveFrameToggle(layer, 'compass', true);
  const showSideArcs = resolveFrameToggle(layer, 'sideArcs', true);
  const showModeDock = resolveFrameToggle(layer, 'modeDock', true);
  const yawHeading = resolveFrameParam(layer, 'heading', 0, -180, 180);
  const curvePct = resolveFrameParam(layer, 'curveDepth', 50, 0, 100);
  const margin = S * 0.03;

  const mode = resolveFrameField(layer, 'mode', '360°', true);
  const quality = resolveFrameField(layer, 'quality', '8K · 30', true);
  const fov = resolveFrameField(layer, 'fov', 'WIDE', true);
  const timer = resolveFrameField(layer, 'timer', '00:42', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  // Subtle curved panoramic lens perimeter arcs on left & right edges
  if (showSideArcs) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(ink, 0.44);
    ctx.lineWidth = hairline * 1.15;
    ctx.lineCap = 'round';
    const arcInset = margin + S * 0.016;
    const curveDepth = S * (0.004 + (curvePct / 100) * 0.048);
    ctx.beginPath();
    ctx.moveTo(arcInset + curveDepth, H * 0.24);
    ctx.quadraticCurveTo(arcInset, H * 0.5, arcInset + curveDepth, H * 0.76);
    ctx.moveTo(W - arcInset - curveDepth, H * 0.24);
    ctx.quadraticCurveTo(W - arcInset, H * 0.5, W - arcInset - curveDepth, H * 0.76);
    ctx.stroke();

    // Midpoint spherical horizon ticks along side arcs
    ctx.strokeStyle = hexToRgba(accent, 0.8);
    ctx.lineWidth = hairline * 1.05;
    const tickLen = Math.max(S * 0.014, curveDepth * 0.65);
    ctx.beginPath();
    ctx.moveTo(arcInset + curveDepth * 0.25, H * 0.5);
    ctx.lineTo(arcInset + curveDepth * 0.25 + tickLen, H * 0.5);
    ctx.moveTo(W - arcInset - curveDepth * 0.25, H * 0.5);
    ctx.lineTo(W - arcInset - curveDepth * 0.25 - tickLen, H * 0.5);
    ctx.stroke();
    ctx.restore();
  }

  // Top-left: luminous 360° pill + quality pill
  const topY = margin + S * 0.022;
  const padX = margin + S * 0.032;
  const pillH = S * 0.058;
  let lx = padX;
  if (mode.enabled) {
    lx += drawGlassBadge(ctx, lx, topY, pillH, mode.text, ink, hairline, {
      tint: accent,
      alpha: Math.max(0.24, glassA * 0.88),
      textColor: '#ffffff',
      active: true,
      maxWidth: W * 0.22,
    }) + S * 0.014;
  }
  if (quality.enabled) {
    drawGlassBadge(ctx, lx, topY, pillH, quality.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.26,
    });
  }

  // Top-center: dynamic frosted-glass yaw / azimuth tape (landscape)
  if (showCompass && !isPortrait && W > S * 1.12) {
    const yawW = Math.min(W * 0.28, S * 0.28);
    drawDynamicCompassTape(ctx, (W - yawW) / 2, topY, yawW, pillH, yawHeading, 'yaw', ink, accent, hairline, glassA);
  }

  // Top-right: REC timer pill
  if (timer.enabled) {
    const font = `600 ${Math.max(7, pillH * 0.54)}px ${MONO_FONT}`;
    ctx.save();
    ctx.font = font;
    const tw = ctx.measureText(timer.text).width;
    ctx.restore();
    const recW = pillH * 0.88 + pillH * 0.4 + pillH * 0.3 + tw;
    drawRecPill(ctx, W - padX - recW, topY, pillH, timer.text, '#ff453a', ink, hairline);
  }

  // Movable hollow circular 360° tracking ring
  const focus = resolveFocusPosition(ACTION_360_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawCircularFocusRing(ctx, focus.x * W, focus.y * H, S * 0.072, ink, accent, hairline, 'track');
  }

  // Bottom-center: toggleable frosted-glass spherical FOV switcher dock with mini globe icon
  const dockH = S * 0.074;
  const dockY = H - margin - S * 0.026 - dockH;
  if (showModeDock) {
    const dockW = Math.min(W - padX * 2, S * (isPortrait ? 0.64 : 0.54));
    const dockX = (W - dockW) / 2;
    drawGlassPill(ctx, dockX, dockY, dockW, dockH, {
      tint: '#0c101b',
      alpha: Math.min(0.86, glassA * 1.1),
      rimColor: ink,
      rimAlpha: 0.44,
      sheen: 0.16,
      borderWidth: hairline * 0.9,
    });

    // Mini spherical meridian globe emblem on left of dock
    const gr = dockH * 0.28;
    const gx = dockX + dockH * 0.52;
    const gy = dockY + dockH / 2;
    ctx.save();
    ctx.strokeStyle = hexToRgba(accent, 0.9);
    ctx.lineWidth = Math.max(0.8, hairline * 0.9);
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(gx, gy, gr * 0.48, gr, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gx - gr, gy);
    ctx.lineTo(gx + gr, gy);
    ctx.stroke();
    ctx.restore();

    // Three lens projection tabs inside dock
    const tabLeft = gx + gr + dockH * 0.32;
    const tabRight = dockX + dockW - dockH * 0.24;
    const tabs = ['LINEAR', fov.enabled ? fov.text : 'WIDE', '360°'];
    const tabW = (tabRight - tabLeft) / tabs.length;
    tabs.forEach((lbl, idx) => {
      const tx = tabLeft + idx * tabW;
      const active = idx === 1;
      if (active) {
        drawGlassPill(ctx, tx + S * 0.004, dockY + dockH * 0.14, tabW - S * 0.008, dockH * 0.72, {
          tint: accent,
          alpha: 0.3,
          rimColor: accent,
          rimAlpha: 0.78,
          sheen: 0.18,
          borderWidth: hairline * 0.85,
        });
      }
      drawGlassText(ctx, lbl, tx + tabW / 2, dockY + dockH / 2 + S * 0.001, {
        font: `${active ? 700 : 500} ${Math.max(6, dockH * 0.33)}px ${UI_FONT}`,
        color: active ? '#ffffff' : ink,
        alpha: active ? 0.98 : 0.7,
        align: 'center',
        shadowBlur: 2,
        maxWidth: tabW - S * 0.012,
      });
    });
  }

  if (caption.enabled) {
    const capH = S * 0.048;
    const capY = isPortrait ? (showModeDock ? dockY - capH - S * 0.016 : H - margin - S * 0.026 - capH) : topY + pillH + S * 0.014;
    drawGlassBadge(ctx, padX, capY, capH, caption.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * 0.56,
    });
  }
};

// ============================================================================
// 4. Pocket Gimbal Vlog (口袋云台 Vlog)
// ============================================================================
export const drawPocketGimbalFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(POCKET_GIMBAL_GLASS, layer), 0.84);
  const showAudio = resolveFrameToggle(layer, 'audioMeter', true);
  const showBattery = resolveFrameToggle(layer, 'battery', true);
  const showTrackBadge = resolveFrameToggle(layer, 'trackBadge', true);
  const zoomPos = resolveFrameParam(layer, 'zoomPos', 40, 0, 100);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 82, 5, 100);
  const audioLevel = resolveFrameParam(layer, 'audioLevel', 70, 0, 100);
  const margin = S * 0.028;

  const timer = resolveFrameField(layer, 'timer', '02:09', true);
  const mode = resolveFrameField(layer, 'mode', 'FOLLOW', true);
  const quality = resolveFrameField(layer, 'quality', '4K · 60', true);
  const zoom = resolveFrameField(layer, 'zoom', '1.0×', true);
  const tag = resolveFrameField(layer, 'tag', 'MIC · PRO', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  // Clean glass touchscreen outer frame
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(margin * 0.6, margin * 0.6, W - margin * 1.2, H - margin * 1.2, S * 0.036);
  ctx.strokeStyle = hexToRgba(ink, 0.28);
  ctx.lineWidth = hairline * 0.95;
  ctx.stroke();
  ctx.restore();

  const padX = margin + S * 0.03;
  const topY = margin + S * 0.026;
  const pillH = S * 0.056;

  // Top-left: REC timer glass pill
  if (timer.enabled) {
    drawRecPill(ctx, padX, topY, pillH, timer.text, '#ff453a', ink, hairline);
  }

  // Top-center: 3-axis gimbal mode glass pill with gimbal ring icon
  if (mode.enabled && !isPortrait) {
    const mFont = `600 ${Math.max(6.5, pillH * 0.44)}px ${UI_FONT}`;
    const clipped = ellipsisText(ctx, mode.text, mFont, W * 0.26);
    ctx.save();
    ctx.font = mFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const mW = Math.max(pillH * 2.4, tw + pillH * 1.28);
    const mX = (W - mW) / 2;
    drawGlassPill(ctx, mX, topY, mW, pillH, {
      tint: '#0d1118',
      alpha: glassA,
      rimColor: accent,
      rimAlpha: 0.52,
      sheen: 0.16,
      borderWidth: hairline * 0.9,
    });
    // Mini 3-axis gimbal emblem
    const gx = mX + pillH * 0.48;
    const gy = topY + pillH / 2;
    const gr = pillH * 0.22;
    ctx.save();
    ctx.strokeStyle = hexToRgba(accent, 0.95);
    ctx.lineWidth = Math.max(0.85, hairline * 0.95);
    ctx.beginPath();
    ctx.arc(gx, gy, gr, -Math.PI * 0.75, Math.PI * 0.75);
    ctx.stroke();
    ctx.fillStyle = hexToRgba(ink, 0.92);
    ctx.beginPath();
    ctx.arc(gx, gy, gr * 0.36, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    drawGlassText(ctx, clipped, gx + gr + pillH * 0.22, gy + S * 0.001, {
      font: mFont,
      color: ink,
      alpha: 0.94,
      shadowBlur: 2,
    });
  }

  // Top-right: quality badge + battery icon
  const batH = pillH * 0.44;
  const batW = batH * 1.9;
  const batX = W - padX - batW;
  if (showBattery) {
    drawBatteryIcon(ctx, batX, topY + (pillH - batH) / 2, batW, batH, batteryLevel / 100, ink, hairline * 0.95);
  }
  if (quality.enabled) {
    const qFont = `600 ${Math.max(6.5, pillH * 0.48)}px ${UI_FONT}`;
    const maxQw = W * 0.28;
    const clipped = ellipsisText(ctx, quality.text, qFont, maxQw - pillH * 0.84);
    ctx.save();
    ctx.font = qFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const qW = Math.max(pillH * 1.4, tw + pillH * 0.84);
    const qRight = showBattery ? batX - S * 0.014 : W - padX;
    drawGlassBadge(ctx, qRight - qW, topY, pillH, clipped, ink, hairline, { alpha: glassA });
  }

  // Movable active subject face-tracking box (hollow center, optional TRACK tag above top-left corner)
  const focus = resolveFocusPosition(POCKET_GIMBAL_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    const bw = S * 0.17;
    const bh = S * 0.17;
    drawRoundedBrackets(ctx, fx - bw / 2, fy - bh / 2, bw, bh, S * 0.032, S * 0.016, hairline * 1.35, accent, 0.9);
    if (showTrackBadge) {
      const chipH = S * 0.036;
      drawGlassBadge(ctx, fx - bw / 2, fy - bh / 2 - chipH - S * 0.008, chipH, 'TRACK', ink, hairline * 0.8, {
        tint: accent,
        alpha: 0.34,
        textColor: '#ffffff',
        active: true,
      });
    }
  }

  // Right-side frosted-glass vertical zoom rocker slider (landscape) or horizontal zoom pill (portrait)
  if (zoom.enabled) {
    if (!isPortrait) {
      const railW = S * 0.068;
      const railH = Math.min(H * 0.44, S * 0.32);
      const railX = W - padX - railW;
      const railY = (H - railH) / 2;
      drawGlassPill(ctx, railX, railY, railW, railH, {
        tint: '#0c1018',
        alpha: glassA,
        rimColor: ink,
        rimAlpha: 0.38,
        sheen: 0.15,
        borderWidth: hairline * 0.85,
      });
      // Vertical track split cleanly around the translucent zoom thumb so no line cuts behind text
      const cx = railX + railW / 2;
      const t0 = railY + railW * 0.54;
      const t1 = railY + railH - railW * 0.54;
      const thumbW = railW * 0.88;
      const thumbH = railW * 0.78;
      const travelTop = t0 + thumbH * 0.36;
      const travelBot = t1 - thumbH * 0.36;
      const thumbY = travelBot - (travelBot - travelTop) * (zoomPos / 100);
      const trackGap = thumbH / 2 + Math.max(2, railW * 0.14);

      ctx.save();
      ctx.strokeStyle = hexToRgba(ink, 0.34);
      ctx.lineWidth = Math.max(1, hairline * 1.0);
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (thumbY - trackGap > t0 + 1) {
        ctx.moveTo(cx, t0);
        ctx.lineTo(cx, thumbY - trackGap);
      }
      if (t1 - 1 > thumbY + trackGap) {
        ctx.moveTo(cx, thumbY + trackGap);
        ctx.lineTo(cx, t1);
      }
      ctx.stroke();
      drawGlassPanel(ctx, cx - thumbW / 2, thumbY - thumbH / 2, thumbW, thumbH, thumbH / 2, {
        tint: accent,
        alpha: 0.34,
        rimColor: accent,
        rimAlpha: 0.88,
        sheen: 0.2,
        borderWidth: hairline * 0.9,
      });
      ctx.restore();
      drawGlassText(ctx, zoom.text, cx, thumbY + S * 0.001, {
        font: `700 ${Math.max(4.5, railW * 0.23)}px ${MONO_FONT}`,
        color: '#ffffff',
        alpha: 0.98,
        align: 'center',
        shadowBlur: 2,
        maxWidth: thumbW * 0.84,
      });
    } else {
      const zpH = S * 0.052;
      const zpW = S * 0.18;
      drawGlassPill(ctx, W - padX - zpW, H - margin - S * 0.028 - zpH, zpW, zpH, {
        tint: '#0c1018',
        alpha: glassA,
        rimColor: accent,
        rimAlpha: 0.56,
        sheen: 0.15,
        borderWidth: hairline * 0.85,
      });
      drawGlassText(ctx, zoom.text, W - padX - zpW / 2, H - margin - S * 0.028 - zpH / 2, {
        font: `700 ${Math.max(6.5, zpH * 0.44)}px ${MONO_FONT}`,
        color: accent,
        alpha: 0.96,
        align: 'center',
        shadowBlur: 2,
        maxWidth: zpW - zpH * 0.6,
      });
    }
  }

  // Bottom-left: frosted-glass stereo mic audio pill
  const botH = S * 0.056;
  const botY = H - margin - S * 0.028 - botH;
  const vuW = S * 0.115;
  if (tag.enabled && showAudio) {
    const tagFont = `600 ${Math.max(6, botH * 0.44)}px ${UI_FONT}`;
    const maxTw = W * 0.26;
    const clipped = ellipsisText(ctx, tag.text, tagFont, maxTw);
    ctx.save();
    ctx.font = tagFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const boxW = botH * 0.85 + tw + S * 0.022 + vuW;
    drawGlassPill(ctx, padX, botY, boxW, botH, {
      tint: '#0c1018',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    drawGlassText(ctx, clipped, padX + botH * 0.42, botY + botH / 2, {
      font: tagFont,
      color: ink,
      alpha: 0.9,
      shadowBlur: 2,
    });
    drawAudioBars(ctx, padX + botH * 0.42 + tw + S * 0.018, botY + botH * 0.28, vuW, botH * 0.44, ink, accent, audioLevel);
  } else if (tag.enabled) {
    drawGlassBadge(ctx, padX, botY, botH, tag.text, ink, hairline, { alpha: glassA, maxWidth: W * 0.34 });
  } else if (showAudio) {
    drawGlassPill(ctx, padX, botY, vuW + botH * 0.7, botH, {
      tint: '#0c1018',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.36,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    drawAudioBars(ctx, padX + botH * 0.35, botY + botH * 0.28, vuW, botH * 0.44, ink, accent, audioLevel);
  }

  // Portrait gimbal mode pill or optional caption
  if (caption.enabled) {
    const capFont = `500 ${Math.max(6.5, botH * 0.44)}px ${UI_FONT}`;
    const maxCw = W * 0.36;
    const clipped = ellipsisText(ctx, caption.text, capFont, maxCw - botH * 0.8);
    ctx.save();
    ctx.font = capFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const cW = Math.max(botH * 1.8, tw + botH * 0.84);
    const cX = isPortrait ? padX : W - padX - cW;
    const cY = isPortrait ? topY + pillH + S * 0.014 : botY;
    drawGlassBadge(ctx, cX, cY, botH, clipped, ink, hairline, { alpha: glassA });
  } else if (isPortrait && mode.enabled) {
    drawGlassBadge(ctx, padX, topY + pillH + S * 0.014, S * 0.048, mode.text, ink, hairline, {
      tint: accent,
      alpha: Math.max(0.2, glassA * 0.85),
      textColor: accent,
      active: true,
    });
  }
};

// ============================================================================
// 5. Aerial Drone HUD (航拍无人机)
// ============================================================================
export const drawFpvDroneFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(FPV_DRONE_GLASS, layer), 0.84);
  const showHorizon = resolveFrameToggle(layer, 'horizon', true);
  const showLadders = resolveFrameToggle(layer, 'ladders', true);
  const showSignal = resolveFrameToggle(layer, 'signal', true);
  const tiltDeg = resolveFrameParam(layer, 'tilt', -2, -25, 25);
  const pitchDeg = resolveFrameParam(layer, 'pitch', -15, -90, 30);
  const batteryLevel = resolveFrameParam(layer, 'batteryLevel', 84, 5, 100);
  const margin = S * 0.028;
  const barH = S * 0.064;
  const barR = S * 0.018;

  const mode = resolveFrameField(layer, 'mode', 'CINE', true);
  const altitude = resolveFrameField(layer, 'altitude', 'H 128m', true);
  const distance = resolveFrameField(layer, 'distance', 'D 340m', true);
  const speed = resolveFrameField(layer, 'speed', '12.4 m/s', true);
  const format = resolveFrameField(layer, 'format', '4K60 · LOG', true);
  const caption = resolveFrameField(layer, 'caption', '', false);

  // Top translucent flight telemetry bar
  drawGlassPanel(ctx, margin, margin, W - margin * 2, barH, barR, {
    tint: '#0a1017',
    alpha: glassA,
    rimColor: ink,
    rimAlpha: 0.36,
    sheen: 0.14,
    borderWidth: hairline * 0.9,
  });

  const badgeH = barH * 0.62;
  const badgeY = margin + (barH - badgeH) / 2;
  let lx = margin + barH * 0.24;
  if (mode.enabled) {
    lx += drawGlassBadge(ctx, lx, badgeY, badgeH, mode.text, ink, hairline, {
      tint: accent,
      alpha: 0.28,
      textColor: accent,
      active: true,
      maxWidth: W * 0.2,
    }) + S * 0.016;
  }

  // GPS satellite count + signal bars
  if (showSignal) {
    drawSignalBars(ctx, lx, margin + barH * 0.3, S * 0.036, barH * 0.4, 4, 4, ink, accent);
    lx += S * 0.044;
    drawGlassText(ctx, 'SAT 18', lx, margin + barH / 2, {
      font: `600 ${Math.max(6, barH * 0.32)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.85,
      shadowBlur: 2,
    });
  }

  // Right side of top bar: HD link bars + battery
  const batH = barH * 0.38;
  const batW = batH * 1.9;
  const batX = W - margin - barH * 0.28 - batW;
  drawBatteryIcon(ctx, batX, margin + (barH - batH) / 2, batW, batH, batteryLevel / 100, accent, hairline * 0.95);
  const pctX = batX - S * 0.012;
  drawGlassText(ctx, `${Math.round(batteryLevel)}%`, pctX, margin + barH / 2, {
    font: `600 ${Math.max(6, barH * 0.33)}px ${MONO_FONT}`,
    color: accent,
    alpha: 0.94,
    align: 'right',
    shadowBlur: 2,
  });
  if (showSignal && !isPortrait) {
    drawSignalBars(ctx, pctX - S * 0.095, margin + barH * 0.3, S * 0.034, barH * 0.4, 4, 3, ink);
  }

  if (caption.enabled && !isPortrait) {
    const cLeft = lx + (showSignal ? S * 0.095 : S * 0.01);
    const cRight = pctX - (showSignal ? S * 0.115 : S * 0.06);
    if (cRight > cLeft + S * 0.08) {
      drawGlassText(ctx, caption.text, (cLeft + cRight) / 2, margin + barH / 2, {
        font: `500 ${Math.max(6.5, barH * 0.32)}px ${UI_FONT}`,
        color: ink,
        alpha: 0.88,
        align: 'center',
        shadowBlur: 2,
        maxWidth: cRight - cLeft,
      });
    }
  }

  // Left altitude tick ladder & right gimbal pitch scale
  if (showLadders) {
    const ladderTop = H * 0.27;
    const ladderBot = H * 0.73;
    const leftX = margin + S * 0.022;
    const rightX = W - margin - S * 0.022;
    const pitchNorm = Math.max(0, Math.min(1, (30 - pitchDeg) / 120));
    const pitchActiveIdx = Math.round(pitchNorm * 8);
    ctx.save();
    for (let i = 0; i <= 8; i++) {
      const ry = ladderTop + ((ladderBot - ladderTop) * i) / 8;
      const major = i % 2 === 0;
      const len = major ? S * 0.02 : S * 0.01;
      // Left altitude ladder
      ctx.strokeStyle = i === 4 ? hexToRgba(accent, 0.9) : hexToRgba(ink, major ? 0.56 : 0.3);
      ctx.lineWidth = i === 4 ? hairline * 1.25 : hairline * 0.85;
      ctx.beginPath();
      ctx.moveTo(leftX, ry);
      ctx.lineTo(leftX + len, ry);
      ctx.stroke();

      // Right gimbal pitch scale
      const isPitch = i === pitchActiveIdx;
      ctx.strokeStyle = isPitch ? hexToRgba(accent, 0.95) : hexToRgba(ink, major ? 0.56 : 0.3);
      ctx.lineWidth = isPitch ? hairline * 1.45 : hairline * 0.85;
      ctx.beginPath();
      ctx.moveTo(rightX - (isPitch ? S * 0.026 : len), ry);
      ctx.lineTo(rightX, ry);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Wide center-clear split artificial horizon wings (center pixel strictly transparent)
  if (showHorizon) {
    drawHorizonLevel(ctx, W / 2, H / 2, S * 0.24, S * 0.095, (tiltDeg * Math.PI) / 180, ink, accent, hairline * 0.95, 0.46);
  }

  // Movable hollow ActiveTrack target reticle
  const focus = resolveFocusPosition(FPV_DRONE_FOCUS, layer, isPortrait);
  if (focus.visible) {
    const fx = focus.x * W;
    const fy = focus.y * H;
    drawRoundedBrackets(ctx, fx - S * 0.064, fy - S * 0.052, S * 0.128, S * 0.104, S * 0.024, S * 0.01, hairline * 1.25, accent, 0.86);
  }

  // Bottom translucent flight telemetry bar
  const botH = S * 0.072;
  const botY = H - margin - botH;
  drawGlassPanel(ctx, margin, botY, W - margin * 2, botH, barR, {
    tint: '#0a1017',
    alpha: Math.min(0.86, glassA * 1.08),
    rimColor: ink,
    rimAlpha: 0.38,
    sheen: 0.14,
    borderWidth: hairline * 0.9,
  });

  const teleFs = Math.max(6.5, botH * 0.34);
  const teleFont = `600 ${teleFs}px ${MONO_FONT}`;
  const midY = botY + botH / 2;
  let bx = margin + botH * 0.32;
  const leftFields = isPortrait
    ? [altitude, distance].filter((f) => f.enabled)
    : [altitude, distance, speed].filter((f) => f.enabled);
  const maxLeftEnd = W - margin - (format.enabled ? W * 0.3 : botH * 0.32);

  leftFields.forEach((f, idx) => {
    if (bx >= maxLeftEnd) return;
    const maxW = Math.max(18, (maxLeftEnd - bx) / Math.max(1, leftFields.length - idx) - S * 0.016);
    const label = ellipsisText(ctx, f.text, teleFont, maxW);
    drawGlassText(ctx, label, bx, midY, { font: teleFont, color: ink, alpha: 0.94, shadowBlur: 2 });
    ctx.save();
    ctx.font = teleFont;
    bx += ctx.measureText(label).width + S * 0.026;
    ctx.restore();
  });

  if (format.enabled) {
    const fH = botH * 0.62;
    const fFont = `600 ${Math.max(6, fH * 0.52)}px ${UI_FONT}`;
    const maxFw = W * 0.3;
    const clipped = ellipsisText(ctx, format.text, fFont, maxFw - fH * 0.84);
    ctx.save();
    ctx.font = fFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const fW = Math.max(fH * 1.8, tw + fH * 0.84);
    drawGlassBadge(ctx, W - margin - botH * 0.24 - fW, botY + (botH - fH) / 2, fH, clipped, ink, hairline, {
      alpha: Math.max(0.22, glassA * 0.9),
    });
  }
};

// ============================================================================
// 6. POV / Body / Dash Cam (记录仪视角)
// ============================================================================
export const drawDashBodyCamFrame: FrameRenderer = (ctx, { W, H, S, hairline, isPortrait }, layer) => {
  const ink = layer.stroke;
  const accent = layer.fill;
  const glassA = hudAlpha(resolveGlassOpacity(DASH_BODY_GLASS, layer), 0.86);
  const showBrackets = resolveFrameToggle(layer, 'brackets', true);
  const showAudio = resolveFrameToggle(layer, 'audioMeter', true);
  const showSdIcon = resolveFrameToggle(layer, 'sdIcon', true);
  const audioLevel = resolveFrameParam(layer, 'audioLevel', 68, 0, 100);
  const margin = S * 0.03;

  const rec = resolveFrameField(layer, 'rec', 'REC', true);
  const tag = resolveFrameField(layer, 'tag', 'CAM-01 · POV', true);
  const date = resolveFrameField(layer, 'date', '2026-11-20 21:42:08', true);
  const caption = resolveFrameField(layer, 'caption', '35.68°N 139.76°E', true);
  const quality = resolveFrameField(layer, 'quality', '1080P · 60', true);

  // Crisp tactical corner framing marks
  if (showBrackets) {
    drawRoundedBrackets(
      ctx,
      margin,
      margin,
      W - margin * 2,
      H - margin * 2,
      S * 0.052,
      S * 0.008,
      hairline * 1.15,
      ink,
      0.72,
    );

    // Subtle side sync ticks
    ctx.save();
    ctx.strokeStyle = hexToRgba(ink, 0.38);
    ctx.lineWidth = hairline * 0.85;
    for (const sx of [margin, W - margin]) {
      const dir = sx < W / 2 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(sx, H / 2);
      ctx.lineTo(sx + dir * S * 0.02, H / 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Top-left: REC pill + unit ID badge
  const padX = margin + S * 0.03;
  const topY = margin + S * 0.028;
  const pillH = S * 0.056;
  let lx = padX;
  if (rec.enabled) {
    lx += drawRecPill(ctx, lx, topY, pillH, rec.text, accent, ink, hairline) + S * 0.012;
  }
  if (tag.enabled && (!isPortrait || W > S * 0.78)) {
    drawGlassBadge(ctx, lx, topY + pillH * 0.06, pillH * 0.88, tag.text, ink, hairline, {
      alpha: glassA,
      maxWidth: W * (isPortrait ? 0.34 : 0.3),
    });
  }

  // Top-right: frosted glass ISO timestamp pill + optional SD icon
  if (date.enabled) {
    const dFont = `600 ${Math.max(6.2, pillH * 0.42)}px ${MONO_FONT}`;
    const maxDw = W * (isPortrait ? 0.48 : 0.44);
    const clipped = ellipsisText(ctx, date.text, dFont, maxDw - pillH * 1.25);
    ctx.save();
    ctx.font = dFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const sdW = pillH * 0.36;
    const sdH = pillH * 0.48;
    const boxW = Math.min(maxDw, tw + (showSdIcon ? sdW + pillH * 1.05 : pillH * 0.78));
    const boxX = W - padX - boxW;
    const boxY = isPortrait ? topY + pillH + S * 0.014 : topY;
    drawGlassPill(ctx, boxX, boxY, boxW, pillH, {
      tint: '#0a0e15',
      alpha: glassA,
      rimColor: ink,
      rimAlpha: 0.38,
      sheen: 0.14,
      borderWidth: hairline * 0.85,
    });
    drawGlassText(ctx, clipped, boxX + pillH * 0.38, boxY + pillH / 2 + S * 0.001, {
      font: dFont,
      color: ink,
      alpha: 0.94,
      shadowBlur: 2,
    });
    if (showSdIcon) {
      drawSdCardIcon(ctx, boxX + boxW - pillH * 0.32 - sdW, boxY + (pillH - sdH) / 2, sdW, sdH, ink, hairline * 0.85, 0.8);
    }
  }

  // Optional hollow tactical focus reticle
  const focus = resolveFocusPosition(DASH_BODY_FOCUS, layer, isPortrait);
  if (focus.visible) {
    drawOpenFocusReticle(ctx, focus.x * W, focus.y * H, S * 0.056, S * 0.044, S * 0.018, hairline * 1.05, ink, 0.65);
  }

  // Bottom frosted glass telemetry bar
  const botH = S * 0.064;
  const botY = H - margin - S * 0.024 - botH;
  drawGlassPanel(ctx, padX, botY, W - padX * 2, botH, S * 0.018, {
    tint: '#090d14',
    alpha: Math.min(0.86, glassA * 1.08),
    rimColor: ink,
    rimAlpha: 0.38,
    sheen: 0.14,
    borderWidth: hairline * 0.9,
  });

  const midY = botY + botH / 2;
  let rightLimit = W - padX - botH * 0.32;
  if (showAudio) {
    const vuW = S * 0.105;
    const vuX = rightLimit - vuW;
    drawAudioBars(ctx, vuX, midY - botH * 0.22, vuW, botH * 0.44, ink, accent, audioLevel);
    rightLimit = vuX - S * 0.018;
  }
  if (quality.enabled && !isPortrait) {
    const qH = botH * 0.64;
    const qFont = `600 ${Math.max(6, qH * 0.5)}px ${MONO_FONT}`;
    const clipped = ellipsisText(ctx, quality.text, qFont, W * 0.24);
    ctx.save();
    ctx.font = qFont;
    const tw = ctx.measureText(clipped).width;
    ctx.restore();
    const qW = Math.max(qH * 1.8, tw + qH * 0.84);
    rightLimit -= qW;
    drawGlassBadge(ctx, rightLimit, botY + (botH - qH) / 2, qH, clipped, ink, hairline, { alpha: glassA * 0.85 });
    rightLimit -= S * 0.018;
  }

  if (caption.enabled) {
    const capLeft = padX + botH * 0.36;
    const maxCapW = Math.max(24, rightLimit - capLeft);
    drawGlassText(ctx, caption.text, capLeft, midY, {
      font: `500 ${Math.max(6.2, botH * 0.34)}px ${MONO_FONT}`,
      color: ink,
      alpha: 0.92,
      shadowBlur: 2,
      maxWidth: maxCapW,
    });
  }
};
