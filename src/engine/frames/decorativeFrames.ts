/**
 * Original VRCPA decorative procedural frames (portrait/journal and nightlife/stage).
 * Preserves the classic styles with clean, readable structure.
 */
import type { FrameRenderer } from './primitives';
import { drawDot, drawFourPointStar, drawMirrorCorners, drawPolyline, drawRoundBox } from './primitives';

export const drawKawaiiFrame: FrameRenderer = (ctx, { W, H, S, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  ctx.save();
  ctx.globalAlpha = 0.65;
  ctx.setLineDash([S * 0.004, S * 0.012]);
  drawRoundBox(ctx, S * 0.045, S * 0.045, W - S * 0.09, H - S * 0.09, S * 0.045);
  ctx.restore();

  // Original cat-ear corner tabs, stars, and floating dots around an open portrait area.
  for (const [x, y, a] of [[S * 0.09, S * 0.075, -0.12], [W - S * 0.09, H - S * 0.075, 0.12]] as const) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(-S * 0.045, S * 0.02);
    ctx.lineTo(-S * 0.04, -S * 0.045);
    ctx.lineTo(-S * 0.012, -S * 0.018);
    ctx.quadraticCurveTo(0, -S * 0.027, S * 0.012, -S * 0.018);
    ctx.lineTo(S * 0.04, -S * 0.045);
    ctx.lineTo(S * 0.045, S * 0.02);
    ctx.quadraticCurveTo(0, S * 0.045, -S * 0.045, S * 0.02);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = layer.stroke;
    drawDot(ctx, -S * 0.014, 0, S * 0.003);
    drawDot(ctx, S * 0.014, 0, S * 0.003);
    drawPolyline(ctx, [[-S * 0.006, S * 0.009], [0, S * 0.013], [S * 0.006, S * 0.009]]);
    ctx.restore();
  }

  for (const [x, y, r] of [
    [W - S * 0.075, S * 0.07, 0.025],
    [W - S * 0.13, S * 0.1, 0.013],
    [S * 0.07, H - S * 0.08, 0.023],
    [S * 0.13, H - S * 0.055, 0.012],
  ] as const) {
    drawFourPointStar(ctx, x, y, S * r);
  }

  ctx.save();
  ctx.fillStyle = layer.stroke;
  for (let i = 0; i < 5; i++) {
    drawDot(ctx, S * (0.17 + i * 0.025), S * (0.04 + (i % 2) * 0.012), S * 0.003);
    drawDot(ctx, W - S * (0.17 + i * 0.025), H - S * (0.04 + (i % 2) * 0.012), S * 0.003);
  }
  ctx.restore();
};

export const drawScrapbookFrame: FrameRenderer = (ctx, { W, H, S, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  ctx.save();
  ctx.globalAlpha = 0.65;
  ctx.setLineDash([S * 0.022, S * 0.009]);
  drawRoundBox(ctx, S * 0.04, S * 0.04, W - S * 0.08, H - S * 0.08, S * 0.01);
  ctx.restore();

  const drawTape = (x: number, y: number, angle: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = layer.fill;
    ctx.fillRect(-S * 0.09, -S * 0.022, S * 0.18, S * 0.044);
    ctx.strokeRect(-S * 0.09, -S * 0.022, S * 0.18, S * 0.044);
    ctx.globalAlpha = 0.4;
    for (let i = -4; i < 5; i++) {
      drawPolyline(ctx, [[i * S * 0.019, -S * 0.021], [i * S * 0.019 + S * 0.015, S * 0.021]]);
    }
    ctx.restore();
  };

  drawTape(S * 0.08, S * 0.06, -0.55);
  drawTape(W - S * 0.08, H - S * 0.06, -0.55);
  drawFourPointStar(ctx, W - S * 0.08, S * 0.075, S * 0.025);
  drawFourPointStar(ctx, W - S * 0.125, S * 0.055, S * 0.012);

  ctx.save();
  ctx.translate(S * 0.075, H - S * 0.075);
  ctx.rotate(-0.12);
  drawRoundBox(ctx, -S * 0.035, -S * 0.025, S * 0.09, S * 0.05, S * 0.007, true);
  ctx.beginPath();
  ctx.arc(S * 0.01, 0, S * 0.014, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = layer.stroke;
  drawDot(ctx, -S * 0.022, -S * 0.012, S * 0.003);
  ctx.restore();
};

export const drawSakuraFrame: FrameRenderer = (ctx, { W, H, S, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  const drawFlower = (x: number, y: number, r: number, a: number) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    for (let i = 0; i < 5; i++) {
      ctx.rotate((Math.PI * 2) / 5);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-r * 0.6, -r * 0.5, -r * 0.45, -r * 1.1, 0, -r * 0.78);
      ctx.bezierCurveTo(r * 0.45, -r * 1.1, r * 0.6, -r * 0.5, 0, 0);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = layer.stroke;
    drawDot(ctx, 0, 0, r * 0.12);
    ctx.restore();
  };

  ctx.save();
  ctx.globalAlpha = 0.6;
  drawPolyline(ctx, [[S * 0.05, H * 0.32], [S * 0.05, S * 0.05], [W * 0.45, S * 0.05]]);
  drawPolyline(ctx, [[W - S * 0.05, H * 0.68], [W - S * 0.05, H - S * 0.05], [W * 0.55, H - S * 0.05]]);
  ctx.restore();

  for (const [x, y, a] of [[S * 0.07, S * 0.075, 0], [W - S * 0.07, H - S * 0.075, Math.PI]] as const) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(-S * 0.04, S * 0.14);
    ctx.quadraticCurveTo(S * 0.03, S * 0.02, S * 0.19, -S * 0.025);
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      drawFlower(S * i * 0.045, S * (0.055 - i * 0.023), S * (i % 2 ? 0.025 : 0.035), i * 0.7);
    }
    ctx.restore();
  }

  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(W - S * (0.06 + i * 0.04), S * (0.07 + (i % 2) * 0.03));
    ctx.rotate(i * 0.7);
    ctx.beginPath();
    ctx.ellipse(0, 0, S * 0.007, S * 0.014, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
};

export const drawNeonFrame: FrameRenderer = (ctx, { W, H, S, line, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  drawMirrorCorners(ctx, W, H, () => {
    for (let pass = 0; pass < 3; pass++) {
      ctx.save();
      ctx.globalAlpha = [0.08, 0.2, 1][pass];
      ctx.lineWidth = Math.max(0.7, line * 0.22) * [7, 3, 1][pass];
      ctx.strokeStyle = layer.stroke;
      drawPolyline(ctx, [[S * 0.035, S * 0.2], [S * 0.035, S * 0.065], [S * 0.065, S * 0.035], [S * 0.2, S * 0.035]]);
      ctx.strokeStyle = layer.fill;
      drawPolyline(ctx, [[S * 0.055, S * 0.15], [S * 0.055, S * 0.08], [S * 0.08, S * 0.055], [S * 0.15, S * 0.055]]);
      ctx.restore();
    }
  });
  for (const y of [S * 0.035, H - S * 0.035]) {
    ctx.save();
    ctx.strokeStyle = layer.fill;
    drawPolyline(ctx, [[W * 0.4, y], [W * 0.6, y]]);
    ctx.restore();
  }
  for (const x of [S * 0.035, W - S * 0.035]) {
    ctx.save();
    ctx.fillStyle = layer.fill;
    for (let i = 0; i < 3; i++) drawDot(ctx, x, H * 0.5 + (i - 1) * S * 0.014, S * 0.003);
    ctx.restore();
  }
};

export const drawHudFrame: FrameRenderer = (ctx, { W, H, S, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  drawMirrorCorners(ctx, W, H, () => {
    drawPolyline(ctx, [[S * 0.025, S * 0.19], [S * 0.025, S * 0.025], [S * 0.19, S * 0.025]]);
    ctx.save();
    ctx.globalAlpha = 0.5;
    drawPolyline(ctx, [[S * 0.045, S * 0.13], [S * 0.045, S * 0.045], [S * 0.13, S * 0.045]]);
    ctx.restore();
    for (let i = 0; i < 5; i++) {
      drawPolyline(ctx, [[S * (0.065 + i * 0.02), S * 0.025], [S * (0.065 + i * 0.02), S * 0.035]]);
    }
  });
  ctx.save();
  ctx.globalAlpha = 0.65;
  for (const y of [S * 0.025, H - S * 0.025]) {
    drawPolyline(ctx, [
      [W * 0.38, y],
      [W * 0.48, y],
      [W * 0.49, y + S * 0.008],
      [W * 0.51, y + S * 0.008],
      [W * 0.52, y],
      [W * 0.62, y],
    ]);
  }
  ctx.restore();
  for (const x of [S * 0.025, W - S * 0.025]) {
    drawPolyline(ctx, [[x - S * 0.008, H * 0.5], [x + S * 0.008, H * 0.5]]);
    drawPolyline(ctx, [[x, H * 0.5 - S * 0.02], [x, H * 0.5 + S * 0.02]]);
  }
  ctx.save();
  ctx.fillStyle = layer.stroke;
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(W - S * (0.065 + i * 0.015), H - S * 0.045, S * 0.006, S * (0.008 + (i % 3) * 0.004));
  }
  ctx.restore();
};

export const drawStageFrame: FrameRenderer = (ctx, { W, H, S, decoLine }, layer) => {
  ctx.lineWidth = decoLine;
  drawMirrorCorners(ctx, W, H, () => {
    const grad = ctx.createLinearGradient(0, 0, S * 0.22, S * 0.22);
    grad.addColorStop(0, `${layer.stroke}70`);
    grad.addColorStop(1, `${layer.stroke}00`);
    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(S * 0.04, S * 0.02);
    ctx.lineTo(S * 0.29, S * 0.13);
    ctx.lineTo(S * 0.13, S * 0.29);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawPolyline(ctx, [[S * 0.035, S * 0.13], [S * 0.035, S * 0.035], [S * 0.13, S * 0.035]]);
  });
  for (let i = 0; i < 11; i++) {
    const x = S * 0.09 + ((W - S * 0.18) * i) / 10;
    const h = S * (0.008 + 0.018 * Math.abs(Math.sin(i * 1.8)));
    ctx.save();
    ctx.strokeStyle = i % 2 ? layer.stroke : layer.fill;
    drawPolyline(ctx, [[x, H - S * 0.04], [x, H - S * 0.04 - h]]);
    ctx.restore();
  }
  drawFourPointStar(ctx, S * 0.09, S * 0.09, S * 0.024);
  drawFourPointStar(ctx, W - S * 0.09, S * 0.09, S * 0.024);
  drawFourPointStar(ctx, W / 2, S * 0.04, S * 0.014);
};
