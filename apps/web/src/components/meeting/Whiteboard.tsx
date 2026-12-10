'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDataChannel, useLocalParticipant, useParticipants } from '@livekit/components-react';
import type { RemoteParticipant } from 'livekit-client';
import { FiChevronLeft, FiChevronRight, FiDownload, FiFilePlus, FiImage, FiTrash, FiX } from 'react-icons/fi';
import { DrawSurface, DrawToolbar, type Pen } from './DrawSurface';
import { El, drawAll, newId, validEl } from './drawing';
import { isStaffRole, useMyRole, useRoomApi, useRoomState } from './roomHooks';

/**
 * The shared whiteboard: white pages everyone sees instead of the video while
 * it is open. The host and co-hosts draw, add pages and move between them
 * (everyone follows). Participants draw only when the host allows it, and can
 * only rub out their own lines. Changes travel as LiveKit data messages on the
 * "board" topic; the host's browser saves the whole board to the server, so
 * people joining later (or after a reload) see it.
 */
interface Page {
  id: string;
  els: El[];
}
interface Doc {
  pages: Page[];
  current: number;
}

type Msg =
  | { t: 'add'; pg: string; el: El }
  | { t: 'live'; pg: string; el: El | null }
  | { t: 'erase'; pg: string; ids: string[] }
  | { t: 'clear'; pg: string }
  | { t: 'page+'; id: string; at: number }
  | { t: 'page-'; id: string }
  | { t: 'goto'; i: number }
  | { t: 'sync?' }
  | { t: 'sync'; doc: Doc };

const MAX_PAGES = 30;
const MAX_ELS_PER_PAGE = 3000;
const EXPORT_W = 1600;
const EXPORT_H = 900;
const enc = (m: Msg) => new TextEncoder().encode(JSON.stringify(m));
const blank = (): Doc => ({ pages: [{ id: newId(), els: [] }], current: 0 });

function validDoc(x: unknown): x is Doc {
  const d = x as Doc;
  return !!d && Array.isArray(d.pages) && d.pages.length > 0 && d.pages.length <= MAX_PAGES && d.pages.every((p) => typeof p.id === 'string' && Array.isArray(p.els));
}
function cleanDoc(d: Doc): Doc {
  const pages = d.pages.map((p) => ({ id: p.id, els: p.els.filter(validEl).slice(0, MAX_ELS_PER_PAGE) }));
  return { pages, current: Math.min(Math.max(0, Number(d.current) || 0), pages.length - 1) };
}

export function Whiteboard({ notify }: { notify: (t: string) => void }) {
  const api = useRoomApi();
  const role = useMyRole();
  const staff = role === 'HOST' || role === 'COHOST';
  const { boardDraw } = useRoomState();
  const { localParticipant } = useLocalParticipant();
  const me = localParticipant.identity;
  const people = useParticipants();
  const hostHere = people.some((p) => !p.isLocal && p.attributes?.role === 'HOST');
  // The host's browser saves the board; a co-host does it when the host is away.
  const saver = role === 'HOST' || (role === 'COHOST' && !hostHere);
  const saverRef = useRef(saver);
  saverRef.current = saver;
  const canDraw = staff || boardDraw;

  const [doc, setDoc] = useState<Doc>(blank);
  const docRef = useRef(doc);
  docRef.current = doc;
  const [drafts, setDrafts] = useState<Record<string, El & { pg: string }>>({});
  const [pen, setPen] = useState<Pen>({ tool: 'pen', colour: '#111827', size: 'medium' });
  const [loaded, setLoaded] = useState(false);
  const dirty = useRef(false);

  const allowAll = useRef(boardDraw);
  allowAll.current = boardDraw;

  const apply = useCallback((m: Msg, from: { identity: string; staff: boolean }) => {
    setDoc((d) => {
      const pages = d.pages;
      const idx = 'pg' in m ? pages.findIndex((p) => p.id === m.pg) : -1;
      switch (m.t) {
        case 'add': {
          if (idx < 0 || !validEl(m.el) || pages[idx].els.length >= MAX_ELS_PER_PAGE || pages[idx].els.some((e) => e.id === m.el.id)) return d;
          const next = [...pages];
          next[idx] = { ...pages[idx], els: [...pages[idx].els, { ...m.el, by: from.identity }] };
          return { ...d, pages: next };
        }
        case 'erase': {
          if (idx < 0 || !Array.isArray(m.ids)) return d;
          const ids = new Set(m.ids.map(String));
          const next = [...pages];
          next[idx] = { ...pages[idx], els: pages[idx].els.filter((e) => !(ids.has(e.id) && (from.staff || e.by === from.identity))) };
          return { ...d, pages: next };
        }
        case 'clear': {
          if (idx < 0 || !from.staff) return d;
          const next = [...pages];
          next[idx] = { ...pages[idx], els: [] };
          return { ...d, pages: next };
        }
        case 'page+': {
          if (!from.staff || pages.length >= MAX_PAGES || pages.some((p) => p.id === m.id)) return d;
          const at = Math.min(Math.max(0, Number(m.at) || 0), pages.length);
          const next = [...pages.slice(0, at), { id: m.id, els: [] }, ...pages.slice(at)];
          return { pages: next, current: at };
        }
        case 'page-': {
          if (!from.staff || pages.length <= 1) return d;
          const next = pages.filter((p) => p.id !== m.id);
          if (next.length === pages.length) return d;
          return { pages: next, current: Math.min(d.current, next.length - 1) };
        }
        case 'goto':
          if (!from.staff) return d;
          return { ...d, current: Math.min(Math.max(0, Number(m.i) || 0), pages.length - 1) };
        case 'sync':
          return from.staff && validDoc(m.doc) ? cleanDoc(m.doc) : d;
        default:
          return d;
      }
    });
    if (m.t !== 'sync') dirty.current = true;
  }, []);

  const { send } = useDataChannel('board', (msg) => {
    const p = msg.from as RemoteParticipant | undefined;
    if (!p) return;
    let m: Msg;
    try {
      m = JSON.parse(new TextDecoder().decode(msg.payload));
    } catch {
      return;
    }
    const fromStaff = isStaffRole(p.attributes?.role);
    if (m.t === 'sync?') {
      if (saverRef.current)
        void sendRef.current(enc({ t: 'sync', doc: docRef.current }), { reliable: true, topic: 'board', destinationIdentities: [p.identity] }).catch(() => {});
      return;
    }
    if (m.t === 'live') {
      if (!(fromStaff || allowAll.current) || (m.el && !validEl(m.el))) return;
      setDrafts((d) => {
        const n = { ...d };
        if (m.el) n[p.identity] = { ...m.el, pg: m.pg };
        else delete n[p.identity];
        return n;
      });
      return;
    }
    if ((m.t === 'add' || m.t === 'erase') && !(fromStaff || allowAll.current)) return;
    if (m.t === 'add')
      setDrafts((d) => {
        if (!d[p.identity]) return d;
        const n = { ...d };
        delete n[p.identity];
        return n;
      });
    apply(m, { identity: p.identity, staff: fromStaff });
  });

  // LiveKit gives a new `send` on every render: keep the latest in a ref so `out` stays stable.
  const sendRef = useRef(send);
  sendRef.current = send;
  const out = useCallback((m: Msg, reliable = true) => void sendRef.current(enc(m), { reliable, topic: 'board' }).catch(() => {}), []);

  // Load the saved board, then ask whoever saves it for anything newer.
  useEffect(() => {
    let gone = false;
    api
      .call<{ data: unknown }>('/board')
      .then((r) => {
        if (gone) return;
        if (validDoc(r.data)) setDoc(cleanDoc(r.data));
      })
      .catch(() => {})
      .finally(() => {
        if (gone) return;
        setLoaded(true);
        out({ t: 'sync?' });
      });
    return () => {
      gone = true;
    };
  }, [api, out]);

  // The saver writes the board to the server a moment after it changes.
  useEffect(() => {
    if (!saver || !loaded) return;
    const save = () => {
      if (!dirty.current) return;
      dirty.current = false;
      api.call('/board', { method: 'PUT', body: JSON.stringify({ data: docRef.current }) }).catch((e) => {
        dirty.current = true;
        if (e instanceof Error && /full/i.test(e.message)) notify(e.message);
      });
    };
    const t = setInterval(save, 2000);
    return () => {
      clearInterval(t);
      save(); // board closed: keep the last changes too
    };
  }, [saver, loaded, api, notify]);

  const page = doc.pages[doc.current] ?? doc.pages[0];
  const pageDrafts = useMemo(() => Object.values(drafts).filter((d) => d.pg === page.id), [drafts, page.id]);
  const self = { identity: me, staff };

  function local(m: Msg) {
    apply(m, self);
    out(m);
  }

  function gotoPage(i: number) {
    if (!staff) return;
    local({ t: 'goto', i });
  }

  async function setBoard(changes: { open?: boolean; draw?: boolean }) {
    try {
      await api.call('/live/board', { method: 'POST', body: JSON.stringify(changes) });
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not change the whiteboard.');
    }
  }

  function renderPage(p: Page) {
    const c = document.createElement('canvas');
    c.width = EXPORT_W;
    c.height = EXPORT_H;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, EXPORT_W, EXPORT_H);
    drawAll(ctx, p.els, EXPORT_W, EXPORT_H);
    return c;
  }

  function saveImage() {
    const a = document.createElement('a');
    a.href = renderPage(page).toDataURL('image/png');
    a.download = `whiteboard-page-${doc.current + 1}.png`;
    a.click();
  }

  async function savePdf() {
    try {
      const { jsPDF } = await import('jspdf');
      const pdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [EXPORT_W, EXPORT_H], hotfixes: ['px_scaling'] });
      doc.pages.forEach((p, i) => {
        if (i > 0) pdf.addPage([EXPORT_W, EXPORT_H], 'landscape');
        pdf.addImage(renderPage(p).toDataURL('image/png'), 'PNG', 0, 0, EXPORT_W, EXPORT_H);
      });
      pdf.save('whiteboard.pdf');
    } catch {
      notify('Could not make the PDF.');
    }
  }

  const iconBtn = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 disabled:opacity-30';
  return (
    <div className="flex h-full flex-col gap-2" onClick={(e) => e.stopPropagation()}>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {canDraw && (
          <DrawToolbar
            pen={pen}
            setPen={setPen}
            onUndo={() => {
              const mine = [...page.els].reverse().find((e) => e.by === me);
              if (mine) local({ t: 'erase', pg: page.id, ids: [mine.id] });
            }}
            onClear={staff ? () => confirm('Clear everything on this page?') && local({ t: 'clear', pg: page.id }) : undefined}
            clearLabel="Clear this page"
          />
        )}
        <div className="flex items-center gap-1 rounded-xl bg-white p-1 shadow-lg ring-1 ring-slate-200">
          <button type="button" className={iconBtn} disabled={!staff || doc.current === 0} onClick={() => gotoPage(doc.current - 1)} aria-label="Previous page" title="Previous page">
            <FiChevronLeft />
          </button>
          <span className="px-1 text-xs font-medium tabular-nums text-slate-600">
            Page {doc.current + 1} / {doc.pages.length}
          </span>
          <button
            type="button"
            className={iconBtn}
            disabled={!staff || doc.current >= doc.pages.length - 1}
            onClick={() => gotoPage(doc.current + 1)}
            aria-label="Next page"
            title="Next page"
          >
            <FiChevronRight />
          </button>
          {staff && (
            <>
              <button
                type="button"
                className={iconBtn}
                disabled={doc.pages.length >= MAX_PAGES}
                onClick={() => local({ t: 'page+', id: newId(), at: doc.current + 1 })}
                aria-label="New page"
                title="New page"
              >
                <FiFilePlus />
              </button>
              <button
                type="button"
                className={`${iconBtn} hover:!text-red-600`}
                disabled={doc.pages.length <= 1}
                onClick={() => confirm('Delete this page?') && local({ t: 'page-', id: page.id })}
                aria-label="Delete page"
                title="Delete page"
              >
                <FiTrash />
              </button>
            </>
          )}
          <span className="mx-1 h-6 w-px bg-slate-200" />
          <button type="button" className={iconBtn} onClick={saveImage} aria-label="Save page as image" title="Save this page as an image (PNG)">
            <FiImage />
          </button>
          <button type="button" className={iconBtn} onClick={savePdf} aria-label="Save all pages as PDF" title="Save all pages as PDF">
            <FiDownload />
          </button>
          {staff && (
            <>
              <span className="mx-1 h-6 w-px bg-slate-200" />
              <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-1.5 text-xs font-medium text-slate-700" title="Let participants draw on the whiteboard">
                <input type="checkbox" checked={boardDraw} onChange={(e) => void setBoard({ draw: e.target.checked })} />
                Students draw
              </label>
              <button
                type="button"
                onClick={() => void setBoard({ open: false })}
                className="flex items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                title="Close the whiteboard for everyone (it is kept)"
              >
                <FiX /> Close board
              </button>
            </>
          )}
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <div className="relative max-h-full w-full max-w-full overflow-hidden rounded-xl shadow-2xl ring-1 ring-black/10" style={{ aspectRatio: '16 / 9', maxWidth: 'calc((100dvh - 12rem) * 16 / 9)' }}>
          <DrawSurface
            els={page.els}
            drafts={pageDrafts}
            canDraw={canDraw}
            pen={pen}
            me={me}
            background="#ffffff"
            onCommit={(el) => local({ t: 'add', pg: page.id, el })}
            onErase={(ids) => local({ t: 'erase', pg: page.id, ids })}
            onLive={(el) => out({ t: 'live', pg: page.id, el }, false)}
            canErase={(el) => staff || el.by === me}
          />
          {!canDraw && (
            <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-slate-900/70 px-2.5 py-1 text-[11px] text-white">View only</span>
          )}
        </div>
      </div>
    </div>
  );
}
