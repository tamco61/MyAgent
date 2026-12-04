import { hexToRgba } from './graphClustering';
import type { GraphThemeTokens } from './graphEngine';

export interface LabelBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface LabelBounds {
  width: number;
  height: number;
  padTop?: number;
  padBottom?: number;
  padX?: number;
}

export function truncateLabel(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1).trimEnd()}…`;
}

export function overlapsAnyBox(
  box: LabelBox,
  placed: LabelBox[],
  padX = 7,
  padY = 4
): boolean {
  const ax1 = box.x1 - padX;
  const ay1 = box.y1 - padY;
  const ax2 = box.x2 + padX;
  const ay2 = box.y2 + padY;
  for (let i = 0; i < placed.length; i++) {
    const b = placed[i];
    if (ax1 < b.x2 && ax2 > b.x1 && ay1 < b.y2 && ay2 > b.y1) {
      return true;
    }
  }
  return false;
}

export function isBoxInBounds(box: LabelBox, bounds: LabelBounds): boolean {
  const padTop = bounds.padTop ?? 52;
  const padBottom = bounds.padBottom ?? 18;
  const padX = bounds.padX ?? 8;
  return (
    box.x1 >= padX &&
    box.x2 <= bounds.width - padX &&
    box.y1 >= padTop &&
    box.y2 <= bounds.height - padBottom
  );
}

export function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export interface NodeScreenLabelOptions {
  text: string;
  sx: number;
  sy: number;
  screenR: number;
  fontSize: number;
  fontWeight: string | number;
  alpha: number;
  isHovered: boolean;
  isEmphasized: boolean;
  color: string;
  theme: GraphThemeTokens;
  placed: LabelBox[];
  bounds: LabelBounds;
  padX?: number;
  padY?: number;
}

export function drawNodeScreenLabel(
  ctx: CanvasRenderingContext2D,
  opts: NodeScreenLabelOptions
): boolean {
  const {
    text,
    sx,
    sy,
    screenR,
    fontSize,
    fontWeight,
    alpha,
    isHovered,
    isEmphasized,
    color,
    theme,
    placed,
    bounds,
    padX = 7,
    padY = 4,
  } = opts;

  ctx.save();
  ctx.font = `${fontWeight} ${fontSize}px ${theme.fontSans}`;
  const textW = ctx.measureText(text).width;
  const textH = fontSize * 1.25;
  const gap = Math.max(4, Math.min(8, screenR * 0.25 + 3));

  if (isHovered) {
    const pillPadX = 7;
    const pillPadY = 3.5;
    const pillW = textW + pillPadX * 2;
    const pillH = fontSize + pillPadY * 2;
    const boundPadX = bounds.padX ?? 8;
    const clampedCx = Math.max(
      boundPadX + pillW / 2,
      Math.min(bounds.width - boundPadX - pillW / 2, sx)
    );
    const maxBottom = bounds.height - 16;
    let topY = sy + screenR + gap;
    if (topY + pillH > maxBottom) {
      topY = sy - screenR - gap - pillH;
    }
    topY = Math.max(50, Math.min(maxBottom - pillH, topY));
    const x = clampedCx - pillW / 2;

    ctx.globalAlpha = 1;
    drawRoundedRectPath(ctx, x, topY, pillW, pillH, pillH / 2);
    ctx.fillStyle = theme.halo;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = hexToRgba(color, 0.72);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.labelActive;
    ctx.fillText(text, clampedCx, topY + pillH / 2 + 0.5);

    ctx.restore();
    placed.push({ x1: x, y1: topY, x2: x + pillW, y2: topY + pillH });
    return true;
  }

  const candidateTopYs = [
    sy + screenR + gap,
    sy - screenR - gap - textH,
  ];

  for (let i = 0; i < candidateTopYs.length; i++) {
    const topY = candidateTopYs[i];
    const box: LabelBox = {
      x1: sx - textW / 2,
      y1: topY,
      x2: sx + textW / 2,
      y2: topY + textH,
    };
    if (!isBoxInBounds(box, bounds) || overlapsAnyBox(box, placed, padX, padY)) {
      continue;
    }

    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = theme.halo;
    ctx.strokeText(text, sx, topY);
    ctx.fillStyle = isEmphasized ? theme.labelActive : theme.label;
    ctx.fillText(text, sx, topY);

    ctx.restore();
    placed.push(box);
    return true;
  }

  ctx.restore();
  return false;
}
