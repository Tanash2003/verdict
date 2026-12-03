import { useEffect, useState } from 'react';
import type { Shortlist } from '../../shared/types.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { shortDate } from '../../ui/format.ts';
import { toast } from '../../ui/toast.tsx';
import { createShortlist, defaultShortlistName, listShortlists, setInShortlist } from '../feed/api.ts';

/** Toggle an item's membership in shortlists. Items are referenced, never copied. */
export function ShortlistSheet({ open, onClose, itemId, spaceId, selected, onChange }: {
  open: boolean; onClose: () => void; itemId: string; spaceId: string;
  selected: string[]; onChange: (ids: string[]) => void;
}) {
  const [lists, setLists] = useState<Shortlist[] | null>(null);

  useEffect(() => {
    if (!open) return;
    listShortlists().then(setLists, e => { toast((e as Error).message); setLists([]); });
  }, [open]);

  async function toggle(id: string) {
    const on = !selected.includes(id);
    const nextIds = on ? [...selected, id] : selected.filter(x => x !== id);
    onChange(nextIds);
    try { await setInShortlist(id, itemId, on); }
    catch (e) { onChange(selected); toast((e as Error).message); }
  }

  async function createAndAdd() {
    try {
      const name = prompt('Name this shortlist', defaultShortlistName());
      if (name === null) return;
      const s = await createShortlist(spaceId, name.trim() || defaultShortlistName());
      setLists(l => [s, ...(l ?? [])]);
      await setInShortlist(s.id, itemId, true);
      onChange([...selected, s.id]);
      toast(`Added to ${s.name}`);
    } catch (e) { toast((e as Error).message); }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Add to shortlist">
      <button className="sheet-row sheet-row-new" onClick={createAndAdd}>+ New shortlist</button>
      {lists === null && <p className="muted small pad">Loading…</p>}
      {lists?.map(s => (
        <button key={s.id} className="sheet-row" onClick={() => toggle(s.id)} aria-pressed={selected.includes(s.id)}>
          <span className="sheet-row-text">
            <span>{s.name}</span>
            <span className="muted small">{shortDate(s.created_at)}</span>
          </span>
          <span className={`check ${selected.includes(s.id) ? 'on' : ''}`} aria-hidden>✓</span>
        </button>
      ))}
      <button className="btn btn-lg sheet-done" onClick={onClose}>Done</button>
    </Sheet>
  );
}
