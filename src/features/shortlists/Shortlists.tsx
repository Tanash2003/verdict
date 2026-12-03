import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../shared/supabase.ts';
import type { Shortlist } from '../../shared/types.ts';
import { feedHref, shortDate } from '../../ui/format.ts';
import { Link } from '../../ui/router.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { toast } from '../../ui/toast.tsx';
import { createShortlist, defaultShortlistName, listShortlists } from '../feed/api.ts';
import { useSession } from '../session/session.tsx';

type Row = Shortlist & { count: number | null };

export function Shortlists() {
  const { member } = useSession();
  const [lists, setLists] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setLists(await listShortlists()); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    try {
      const name = prompt('Name this shortlist', defaultShortlistName());
      if (name === null) return;
      const s = await createShortlist(member.space_id, name.trim() || defaultShortlistName());
      setLists(l => [{ ...s, count: 0 }, ...(l ?? [])]);
    } catch (e) { toast((e as Error).message); }
  }

  async function rename(s: Row, name: string) {
    const clean = name.trim();
    if (!clean || clean === s.name) return;
    setLists(l => l?.map(x => (x.id === s.id ? { ...x, name: clean } : x)) ?? null);
    const { error } = await supabase.from('shortlists').update({ name: clean }).eq('id', s.id);
    if (error) { toast(error.message); void load(); }
  }

  async function remove(s: Row) {
    if (!confirm(`Delete “${s.name}”? The items stay saved.`)) return;
    setLists(l => l?.filter(x => x.id !== s.id) ?? null);
    const { error } = await supabase.from('shortlists').delete().eq('id', s.id);
    if (error) { toast(error.message); void load(); }
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="title">Shortlists</h1>
        <button className="btn btn-primary btn-sm" onClick={create}>+ New</button>
      </header>

      {error ? <ErrorState message={error} onRetry={load} />
        : !lists ? <Spinner />
        : lists.length === 0 ? (
          <div className="empty">
            <p>No shortlists yet.</p>
            <p className="muted small">Group things you’re choosing between. Tap “Shortlist” on any item.</p>
          </div>
        ) : (
          <ul className="rows">
            {lists.map(s => (
              <li key={s.id} className="row">
                <Link className="row-main" to={feedHref({ kind: 'shortlist', shortlistId: s.id })}>
                  <span className="row-text">
                    <span className="row-title">{s.name}</span>
                    {/* The creation date always stays visible, even after a rename. */}
                    <span className="muted small">
                      {shortDate(s.created_at)}{s.count != null && ` · ${s.count} item${s.count === 1 ? '' : 's'}`}
                    </span>
                  </span>
                </Link>
                <button className="btn btn-sm btn-quiet" onClick={() => setEditing(s)} aria-label={`Edit ${s.name}`}>Edit</button>
              </li>
            ))}
          </ul>
        )}

      {editing && (
        <EditSheet
          s={editing} onClose={() => setEditing(null)}
          onRename={n => { void rename(editing, n); setEditing(null); }}
          onDelete={() => { setEditing(null); void remove(editing); }}
        />
      )}
    </div>
  );
}

function EditSheet({ s, onClose, onRename, onDelete }: {
  s: Row; onClose: () => void; onRename: (n: string) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(s.name);
  return (
    <Sheet open onClose={onClose} title="Shortlist">
      <label className="field">
        <span>Name</span>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={60} autoFocus />
      </label>
      <p className="muted small pad">Created {shortDate(s.created_at)}</p>
      <button className="btn btn-primary btn-lg" onClick={() => onRename(name)}>Save</button>
      <button className="btn btn-lg btn-danger" onClick={onDelete}>Delete shortlist</button>
    </Sheet>
  );
}
