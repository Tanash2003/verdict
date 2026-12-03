import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Comment, Member } from '../../shared/types.ts';
import { relativeTime } from '../../ui/format.ts';
import { toast } from '../../ui/toast.tsx';
import { addComment, deleteComment, listComments } from './api.ts';

type Row = Comment & { pending?: boolean };

/**
 * Full-height comment thread, oldest at top. The composer stays pinned above the iOS keyboard
 * because the sheet is sized to the visual viewport (see ui/keyboard.ts).
 * Long-press (or right-click) your own comment to delete it.
 */
export function CommentThread({ itemId, userId, members, onClose, onCount }: {
  itemId: string; userId: string; members: Member[];
  onClose: () => void; onCount: (count: number, lastAt: string | null) => void;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [armed, setArmed] = useState<string | null>(null);
  // "Hold a message to delete it" shows once, the first time this person has a comment of their own here.
  const [showHint] = useState(() => !localStorage.getItem('verdict-hint-hold'));
  const hasOwn = !!rows?.some(r => r.author_id === userId && !r.pending);
  useEffect(() => { if (showHint && hasOwn) localStorage.setItem('verdict-hint-hold', '1'); }, [showHint, hasOwn]);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const pressTimer = useRef<number | undefined>(undefined);

  const commit = (next: Row[]) => {
    setRows(next);
    onCount(next.length, next.at(-1)?.created_at ?? null);
  };

  useEffect(() => {
    let alive = true;
    listComments(itemId).then(
      c => { if (alive) { setRows(c); onCount(c.length, c.at(-1)?.created_at ?? null); } },
      e => { if (alive) setError((e as Error).message); },
    );
    return () => { alive = false; };
    // onCount is a fresh closure each render; loading once per item is what we want.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [rows?.length]);

  // Auto-grow the composer up to ~4 lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [text]);

  async function send() {
    const body = text.trim().slice(0, 1000);
    if (!body || !rows) return;
    const temp: Row = {
      id: `tmp-${Date.now()}`, item_id: itemId, space_id: '', author_id: userId, body,
      created_at: new Date().toISOString(), pending: true,
    };
    const before = rows;
    commit([...before, temp]);
    setText('');
    inputRef.current?.focus();
    try {
      const saved = await addComment(itemId, body);
      setRows(cur => (cur ?? []).map(r => (r.id === temp.id ? saved : r)));
    } catch (e) {
      commit(before);
      setText(body);
      toast(`Couldn’t send: ${(e as Error).message}`);
    }
  }

  async function remove(c: Row) {
    if (!rows) return;
    setArmed(null);
    const before = rows;
    commit(rows.filter(r => r.id !== c.id));
    try { await deleteComment(c.id); }
    catch (e) { commit(before); toast(`Couldn’t delete: ${(e as Error).message}`); }
  }

  const startPress = (c: Row) => {
    if (c.author_id !== userId || c.pending) return;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => setArmed(c.id), 450);
  };
  const endPress = () => window.clearTimeout(pressTimer.current);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const name = (id: string) => (id === userId ? 'You' : members.find(m => m.user_id === id)?.display_name ?? 'Partner');

  // Into <body>, above the tab bar (see ui/Sheet.tsx).
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="thread" role="dialog" aria-modal="true" aria-label="Comments" onClick={e => { e.stopPropagation(); setArmed(null); }}>
        <header className="thread-head">
          <h2 className="sheet-title">Comments</h2>
          <button className="thread-close" onClick={onClose}>Done</button>
        </header>

        <div className="thread-list" ref={listRef}>
          {error ? <p className="muted center pad">{error}</p>
            : rows === null ? <div className="centered"><div className="spinner" aria-label="Loading" /></div>
            : rows.length === 0 ? <p className="muted center thread-empty">No comments yet. Say what you think.</p>
            : rows.map((c, k) => {
              const own = c.author_id === userId;
              return (
                <div key={c.id} className={`msg ${own ? 'own' : ''} ${c.pending ? 'pending' : ''}`}>
                  <div
                    className="bubble"
                    onPointerDown={() => startPress(c)} onPointerUp={endPress} onPointerLeave={endPress} onPointerCancel={endPress}
                    onContextMenu={e => { if (own) { e.preventDefault(); setArmed(c.id); } }}
                    onClick={e => e.stopPropagation()}
                  >
                    {c.body}
                  </div>
                  <span className="msg-meta">
                    {own ? '' : `${name(c.author_id)} · `}{c.pending ? 'Sending…' : relativeTime(c.created_at)}
                  </span>
                  {showHint && own && k === rows.findIndex(r => r.author_id === userId) && !c.pending && (
                    <span className="muted small hint">Hold a message to delete it</span>
                  )}
                  {armed === c.id && (
                    <button className="btn btn-sm btn-danger msg-delete" onClick={e => { e.stopPropagation(); void remove(c); }}>
                      Delete
                    </button>
                  )}
                </div>
              );
            })}
        </div>

        <div className="composer">
          <textarea
            ref={inputRef} className="composer-input" rows={1} value={text} maxLength={1000}
            placeholder="Add a comment…" enterKeyHint="send"
            onChange={e => setText(e.target.value)} onKeyDown={onKey}
          />
          <button className="composer-send" disabled={!text.trim() || rows === null} onClick={send} aria-label="Send">
            Send
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
