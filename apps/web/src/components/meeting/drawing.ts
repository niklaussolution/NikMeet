// Shared drawing model for screen annotation and the whiteboard.
// Coordinates are fractions (0..1) of the drawing area, so every screen size
// shows the same picture. Sizes are fractions of the area's width.

export type Tool = 'pen' | 'highlight' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'eraser';
export type ShapeKind = Exclude<Tool, 'eraser'>;

export interface El {
  id: string;
  k: ShapeKind;
  /** Colour (#rrggbb). */
  c: string;
  /** Line width (or font size for text), as a fraction of the area's width. */
  w: number;
  /** Points: x0, y0, x1, y1, ... (two points for shapes and text position). */
  p: number[];
  t?: string;
  /** Identity of who drew it. */
  by?: string;
}

export const COLOURS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#111827', '#ffffff'] as const;
export const SIZES = { thin: 0.0025, medium: 0.005, thick: 0.01 } as const;
export type SizeName = keyof typeof SIZES;
/** Text height for each size, as a fraction of the width. */
export const TEXT_SIZES: Record<SizeName, number> = { thin: 0.018, medium: 0.026, thick: 0.04 };

/** Most points kept in one pen line (longer lines are split, so data messages stay small). */
export const MAX_POINTS = 500;

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
export const point = (x: number, y: number) => [round(x), round(y)];

/** Drops points closer than `min` (fraction of width) to the previous one. */
export function thin(points: number[], min = 0.0015): number[] {
  if (points.length <= 4) return points;
  const out = [points[0], points[1]];
  for (let i = 2; i < points.length - 2; i += 2) {
    const dx = points[i] - out[out.length - 2];
    const dy = points[i + 1] - out[out.length - 1];
    if (dx * dx + dy * dy >= min * min) out.push(points[i], points[i + 1]);
  }
  out.push(points[points.length - 2], points[points.length - 1]);
  return out;
}

/** Is this a sensible element (from another browser)? */
export function validEl(x: unknown): x is El {
  if (!x || typeof x !== 'object') return false;
  const e = x as El;
  return (
    typeof e.id === 'string' &&
    e.id.length <= 40 &&
    ['pen', 'highlight', 'line', 'arrow', 'rect', 'ellipse', 'text'].includes(e.k) &&
    typeof e.c === 'string' &&
    /^#[0-9a-f]{6}$/i.test(e.c) &&
    typeof e.w === 'number' &&
    e.w > 0 &&
    e.w < 0.2 &&
    Array.isArray(e.p) &&
    e.p.length >= 2 &&
    e.p.length <= MAX_POINTS * 2 + 2 &&
    e.p.every((n) => typeof n === 'number' && n >= -0.5 && n <= 1.5) &&
    (e.t === undefined || (typeof e.t === 'string' && e.t.length <= 500))
  );
}

/** Draws elements on a canvas context sized W x H (CSS pixels, already scaled for the screen). */
export function drawAll(ctx: CanvasRenderingContext2D, els: El[], W: number, H: number) {
  for (const e of els) drawEl(ctx, e, W, H);
}

export function drawEl(ctx: CanvasRenderingContext2D, e: El, W: number, H: number) {
  const X = (i: number) => e.p[i] * W;
  const Y = (i: number) => e.p[i] * H;
  const lw = Math.max(1, e.w * W);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = e.c;
  ctx.fillStyle = e.c;
  ctx.lineWidth = lw;
  switch (e.k) {
    case 'pen':
    case 'highlight': {
      if (e.k === 'highlight') {
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = lw * 4;
      }
      ctx.beginPath();
      ctx.moveTo(X(0), Y(1));
      if (e.p.length === 2) ctx.lineTo(X(0) + 0.01, Y(1));
      // Smooth through midpoints.
      for (let i = 2; i < e.p.length - 2; i += 2) {
        const mx = (X(i) + X(i + 2)) / 2;
        const my = (Y(i + 1) + Y(i + 3)) / 2;
        ctx.quadraticCurveTo(X(i), Y(i + 1), mx, my);
      }
      if (e.p.length >= 4) ctx.lineTo(X(e.p.length - 2), Y(e.p.length - 1));
      ctx.stroke();
      break;
    }
    case 'line':
    case 'arrow': {
      const [x1, y1] = [X(0), Y(1)];
      const [x2, y2] = e.p.length >= 4 ? [X(2), Y(3)] : [x1, y1];
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (e.k === 'arrow') {
        const a = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(10, lw * 4);
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(a - Math.PI / 7), y2 - head * Math.sin(a - Math.PI / 7));
        ctx.lineTo(x2 - head * Math.cos(a + Math.PI / 7), y2 - head * Math.sin(a + Math.PI / 7));
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'rect':
    case 'ellipse': {
      const x = Math.min(X(0), X(2)),
        y = Math.min(Y(1), Y(3));
      const w = Math.abs(X(2) - X(0)),
        h = Math.abs(Y(3) - Y(1));
      ctx.beginPath();
      if (e.k === 'rect') ctx.rect(x, y, w, h);
      else ctx.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'text': {
      const size = Math.max(10, e.w * W);
      ctx.font = `600 ${size}px system-ui, -apple-system, Segoe UI, sans-serif`;
      ctx.textBaseline = 'top';
      // A soft outline keeps text readable over any picture.
      ctx.lineWidth = Math.max(2, size / 6);
      ctx.strokeStyle = e.c === '#ffffff' ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.75)';
      (e.t ?? '').split('\n').forEach((line, i) => {
        ctx.strokeText(line, X(0), Y(1) + i * size * 1.2);
        ctx.fillText(line, X(0), Y(1) + i * size * 1.2);
      });
      break;
    }
  }
  ctx.restore();
}

/** Distance (in fractions) from a point to an element, for the eraser. */
export function hits(e: El, x: number, y: number, tol: number, aspect: number): boolean {
  // aspect = H / W, so distances are measured in width units on both axes.
  const d = (ax: number, ay: number, bx: number, by: number) => {
    const [px, py, axx, ayy, bxx, byy] = [x, y * aspect, ax, ay * aspect, bx, by * aspect];
    const dx = bxx - axx,
      dy = byy - ayy;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((px - axx) * dx + (py - ayy) * dy) / len)) : 0;
    const cx = axx + t * dx,
      cy = ayy + t * dy;
    return Math.hypot(px - cx, py - cy);
  };
  const reach = tol + (e.k === 'highlight' ? e.w * 2 : e.w / 2);
  if (e.k === 'pen' || e.k === 'highlight') {
    if (e.p.length === 2) return d(e.p[0], e.p[1], e.p[0], e.p[1]) <= reach;
    for (let i = 0; i < e.p.length - 2; i += 2) if (d(e.p[i], e.p[i + 1], e.p[i + 2], e.p[i + 3]) <= reach) return true;
    return false;
  }
  if (e.k === 'line' || e.k === 'arrow') return d(e.p[0], e.p[1], e.p[2], e.p[3]) <= reach;
  if (e.k === 'rect' || e.k === 'ellipse') {
    const [x1, y1, x2, y2] = [Math.min(e.p[0], e.p[2]), Math.min(e.p[1], e.p[3]), Math.max(e.p[0], e.p[2]), Math.max(e.p[1], e.p[3])];
    if (e.k === 'rect')
      return d(x1, y1, x2, y1) <= reach || d(x2, y1, x2, y2) <= reach || d(x2, y2, x1, y2) <= reach || d(x1, y2, x1, y1) <= reach;
    const cx = (x1 + x2) / 2,
      cy = (y1 + y2) / 2,
      rx = Math.max(0.001, (x2 - x1) / 2),
      ry = Math.max(0.001, (y2 - y1) / 2);
    const r = Math.hypot((x - cx) / rx, (y - cy) / ry);
    return Math.abs(r - 1) * Math.min(rx, ry * aspect) <= reach;
  }
  // text: its box
  const lines = (e.t ?? '').split('\n');
  const width = Math.max(...lines.map((l) => l.length)) * e.w * 0.6;
  const height = (lines.length * e.w * 1.2) / aspect;
  return x >= e.p[0] - tol && x <= e.p[0] + width + tol && y >= e.p[1] - tol && y <= e.p[1] + height + tol;
}
