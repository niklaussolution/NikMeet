'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { BsArrowUpRight, BsCircle, BsEraser, BsFonts, BsPencil, BsSlashLg, BsSquare } from 'react-icons/bs';
import { FiRotateCcw, FiTrash2 } from 'react-icons/fi';
import { MdOutlineHighlight } from 'react-icons/md';
import { COLOURS, El, MAX_POINTS, SIZES, SizeName, TEXT_SIZES, Tool, drawAll, drawEl, hits, newId, point, thin } from './drawing';

export interface Pen {
  tool: Tool;
  colour: string;
  size: SizeName;
}

/**
 * A transparent canvas that fills its parent. Shows `els` (and other people's
 * lines still being drawn, `drafts`) and, when `canDraw`, lets this person
 * draw with `pen`. Finished lines go to `onCommit`; the eraser calls
 * `onErase` with what it touched; `onLive` gets a line while it is drawn.
 */
export function DrawSurface({
  els,
  drafts,
  canDraw,
  pen,
  me,
  onCommit,
  onErase,
  onLive,
  background,
  canErase = () => true,
}: {
  els: El[];
  drafts?: El[];
  canDraw: boolean;
  pen: Pen;
  me: string;
  onCommit: (el: El) => void;
  onErase: (ids: string[]) => void;
  onLive?: (el: El | null) => void;
  /** Fill colour (whiteboard); transparent when left out (screen annotation). */
  background?: string;
  /** Which elements this person may erase. */
  canErase?: (el: El) => boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const current = useRef<El | null>(null);
  const [typing, setTyping] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const erased = useRef(new Set<string>());

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const paint = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !size.w || !size.h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr);
      c.height = Math.round(size.h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, size.w, size.h);
    }
    drawAll(ctx, els, size.w, size.h);
    if (drafts) drawAll(ctx, drafts, size.w, size.h);
    if (current.current) drawEl(ctx, current.current, size.w, size.h);
  }, [els, drafts, size, background]);

  useEffect(paint, [paint]);

  const pos = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return point((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
  };

  const live = useRef(0);
  const sendLive = (el: El | null) => {
    if (!onLive) return;
    const now = Date.now();
    if (el && now - live.current < 120) return;
    live.current = now;
    onLive(el);
  };

  const eraseAt = (x: number, y: number) => {
    const aspect = size.h / Math.max(1, size.w);
    const hit = els.filter((e) => !erased.current.has(e.id) && canErase(e) && hits(e, x, y, 0.012, aspect)).map((e) => e.id);
    if (hit.length) {
      hit.forEach((id) => erased.current.add(id));
      onErase(hit);
    }
  };

  function down(e: React.PointerEvent) {
    if (!canDraw || e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    const [x, y] = pos(e);
    if (pen.tool === 'text') {
      setTyping({ x, y });
      setText('');
      return;
    }
    (e.target as Element).setPointerCapture?.(e.pointerId);
    if (pen.tool === 'eraser') {
      erased.current.clear();
      eraseAt(x, y);
      current.current = { id: 'eraser', k: 'pen', c: '#000000', w: 0, p: [] };
      return;
    }
    const w = SIZES[pen.size];
    const shape = pen.tool !== 'pen' && pen.tool !== 'highlight';
    current.current = { id: newId(), k: pen.tool, c: pen.colour, w, p: shape ? [x, y, x, y] : [x, y], by: me };
    paint();
  }

  function move(e: React.PointerEvent) {
    const cur = current.current;
    if (!cur) return;
    e.preventDefault();
    const [x, y] = pos(e);
    if (cur.id === 'eraser') return eraseAt(x, y);
    if (cur.k === 'pen' || cur.k === 'highlight') {
      cur.p.push(x, y);
      // Very long line: finish this piece and carry on in a new one.
      if (cur.p.length >= MAX_POINTS * 2) {
        onCommit({ ...cur, p: thin(cur.p) });
        current.current = { ...cur, id: newId(), p: [x, y] };
      }
    } else {
      cur.p[2] = x;
      cur.p[3] = y;
    }
    paint();
    sendLive(current.current);
  }

  function up() {
    const cur = current.current;
    current.current = null;
    if (!cur || cur.id === 'eraser') return;
    const p = cur.k === 'pen' || cur.k === 'highlight' ? thin(cur.p) : cur.p;
    const tiny = p.length === 4 && Math.abs(p[2] - p[0]) < 0.003 && Math.abs(p[3] - p[1]) < 0.003;
    if (cur.k !== 'pen' && cur.k !== 'highlight' && tiny) {
      paint();
      sendLive(null);
      return; // a click, not a shape
    }
    onCommit({ ...cur, p });
    sendLive(null);
  }

  function finishText() {
    const t = text.trim();
    if (typing && t) onCommit({ id: newId(), k: 'text', c: pen.colour, w: TEXT_SIZES[pen.size], p: [typing.x, typing.y], t: t.slice(0, 500), by: me });
    setTyping(null);
    setText('');
  }

  return (
    <div ref={wrapRef} className="absolute inset-0" style={{ pointerEvents: canDraw ? 'auto' : 'none' }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        style={{ touchAction: canDraw ? 'none' : 'auto', cursor: canDraw ? (pen.tool === 'text' ? 'text' : 'crosshair') : 'default' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={(e) => canDraw && e.stopPropagation()}
      />
      {typing && (
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={finishText}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              finishText();
            }
            if (e.key === 'Escape') {
              setTyping(null);
              setText('');
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
          rows={1}
          maxLength={500}
          placeholder="Type, then Enter"
          className="absolute z-10 min-w-40 resize rounded border border-brand-500 bg-white/95 px-1.5 py-0.5 text-sm text-ink shadow-lg outline-none"
          style={{ left: `${typing.x * 100}%`, top: `${typing.y * 100}%`, color: pen.colour === '#ffffff' ? '#111827' : pen.colour }}
        />
      )}
    </div>
  );
}

const TOOLS: { tool: Tool; label: string; icon: React.ReactNode }[] = [
  { tool: 'pen', label: 'Pen', icon: <BsPencil /> },
  { tool: 'highlight', label: 'Highlighter', icon: <MdOutlineHighlight /> },
  { tool: 'arrow', label: 'Arrow', icon: <BsArrowUpRight /> },
  { tool: 'line', label: 'Line', icon: <BsSlashLg /> },
  { tool: 'ellipse', label: 'Circle', icon: <BsCircle /> },
  { tool: 'rect', label: 'Box', icon: <BsSquare /> },
  { tool: 'text', label: 'Text', icon: <BsFonts /> },
  { tool: 'eraser', label: 'Eraser', icon: <BsEraser /> },
];

/** Tools, colours and sizes; `children` adds more buttons (pages, export, ...). */
export function DrawToolbar({
  pen,
  setPen,
  onUndo,
  onClear,
  clearLabel = 'Clear all',
  tools = TOOLS.map((t) => t.tool),
  dark = false,
  children,
}: {
  pen: Pen;
  setPen: (p: Pen) => void;
  onUndo?: () => void;
  onClear?: () => void;
  clearLabel?: string;
  tools?: Tool[];
  dark?: boolean;
  children?: React.ReactNode;
}) {
  const btn = (on: boolean) =>
    `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base transition ${
      on ? 'bg-brand-600 text-white' : dark ? 'text-white/85 hover:bg-white/15' : 'text-slate-700 hover:bg-slate-100'
    }`;
  return (
    <div
      className={`flex max-w-full items-center gap-1 overflow-x-auto rounded-xl p-1 shadow-lg ${dark ? 'bg-slate-900/90 ring-1 ring-white/10' : 'bg-white ring-1 ring-slate-200'}`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {TOOLS.filter((t) => tools.includes(t.tool)).map((t) => (
        <button key={t.tool} type="button" title={t.label} aria-label={t.label} aria-pressed={pen.tool === t.tool} className={btn(pen.tool === t.tool)} onClick={() => setPen({ ...pen, tool: t.tool })}>
          {t.icon}
        </button>
      ))}
      <span className={`mx-1 h-6 w-px shrink-0 ${dark ? 'bg-white/20' : 'bg-slate-200'}`} />
      {COLOURS.map((c) => (
        <button
          key={c}
          type="button"
          title="Colour"
          aria-label={`Colour ${c}`}
          aria-pressed={pen.colour === c}
          onClick={() => setPen({ ...pen, colour: c, tool: pen.tool === 'eraser' ? 'pen' : pen.tool })}
          className={`h-6 w-6 shrink-0 rounded-full ring-2 ring-offset-1 ${pen.colour === c ? 'ring-brand-500' : 'ring-transparent'} ${dark ? 'ring-offset-slate-900' : ''}`}
          style={{ background: c, boxShadow: c === '#ffffff' ? 'inset 0 0 0 1px #cbd5e1' : undefined }}
        />
      ))}
      <span className={`mx-1 h-6 w-px shrink-0 ${dark ? 'bg-white/20' : 'bg-slate-200'}`} />
      {(Object.keys(SIZES) as SizeName[]).map((s) => (
        <button key={s} type="button" title={`${s} line`} aria-label={`${s} line`} aria-pressed={pen.size === s} className={btn(pen.size === s)} onClick={() => setPen({ ...pen, size: s })}>
          <span className="rounded-full bg-current" style={{ width: s === 'thin' ? 4 : s === 'medium' ? 7 : 11, height: s === 'thin' ? 4 : s === 'medium' ? 7 : 11 }} />
        </button>
      ))}
      {(onUndo || onClear) && <span className={`mx-1 h-6 w-px shrink-0 ${dark ? 'bg-white/20' : 'bg-slate-200'}`} />}
      {onUndo && (
        <button type="button" title="Undo my last" aria-label="Undo my last" className={btn(false)} onClick={onUndo}>
          <FiRotateCcw />
        </button>
      )}
      {onClear && (
        <button type="button" title={clearLabel} aria-label={clearLabel} className={`${btn(false)} !text-red-500`} onClick={onClear}>
          <FiTrash2 />
        </button>
      )}
      {children}
    </div>
  );
}
