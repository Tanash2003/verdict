import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import type { Category, FeedItem, ItemStatus, StoreId, Verdict } from '../../shared/types.ts';
import { AddButton } from '../../ui/AddButton.tsx';
import { UploadStatus } from '../../ui/UploadStatus.tsx';
import { categoryLabel, formatPrice, itemStoreName, itemTitle, storeLabel } from '../../ui/format.ts';
import { Link } from '../../ui/router.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { toast } from '../../ui/toast.tsx';
import { inProgress, StageBar, useItemProgress, usePollWhile } from '../../ui/progress.tsx';
import { useUploadQueue } from '../../capture/index.ts';
import { getFeed, itemVerdict, setItemStatus } from '../feed/api.ts';
import { useSignedUrls } from '../feed/signedUrls.ts';
import { PushBanner } from '../push/PushBanner.tsx';
import { useSession } from '../session/session.tsx';
import { shareInvite } from '../onboarding/invite.ts';
import { usePairingCode } from '../onboarding/Pair.tsx';
import { openReel, restoreScroll } from './reel.ts';

// Survives the trip to the reel and back, so the list reappears as it was (items, chips, scroll).
const memo: { items: FeedItem[] | null; store: StoreId | null; category: Category | null } = { items: null, store: null, category: null };

const GROUPS: { v: Verdict | 'pending'; label: string }[] = [
  { v: 'yes', label: 'Approved' },
  { v: 'pending', label: 'Pending' },
  { v: 'no', label: 'Rejected' },
];

export function ListView() {
  const { reviewer, partner, member } = useSession();
  const code = usePairingCode(member.space_id);
  const [items, setItems] = useState<FeedItem[] | null>(memo.items);
  const [error, setError] = useState<string | null>(null);
  const [store, setStore] = useState<StoreId | null>(memo.store);
  const [category, setCategory] = useState<Category | null>(memo.category);
  useEffect(() => { memo.items = items; memo.store = store; memo.category = category; }, [items, store, category]);
  useLayoutEffect(() => { restoreScroll('/list'); }, []);

  const load = useCallback(async () => {
    setError(null);
    try { setItems(await getFeed({ kind: 'all' })); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // While screenshots are saving or being read, refresh quietly so rows appear and fill in.
  const q = useUploadQueue();
  const reading = (items ?? []).filter(inProgress).length;
  usePollWhile(q.pending > 0 || q.active || reading > 0, () => {
    getFeed({ kind: 'all' }).then(setItems, () => { /* keep what we have */ });
  });

  const stores = useMemo(() => [...new Set((items ?? []).map(i => i.store).filter((s): s is StoreId => !!s && s !== 'other'))], [items]);
  const cats = useMemo(() => [...new Set((items ?? []).map(i => i.category).filter((c): c is Category => !!c))], [items]);
  const shown = (items ?? []).filter(i => (!store || i.store === store) && (!category || i.category === category));
  const getUrl = useSignedUrls(shown.map(i => i.thumb_path));

  async function archive(item: FeedItem, status: ItemStatus) {
    setItems(cur => cur?.filter(i => i.id !== item.id) ?? null);
    try {
      await setItemStatus(item.id, status);
      toast(status === 'bought' ? 'Marked bought' : 'Dropped', {
        label: 'Undo',
        run: async () => {
          try { await setItemStatus(item.id, 'active'); setItems(cur => (cur ? [...cur, item] : cur)); }
          catch (e) { toast((e as Error).message); }
        },
      });
    } catch (e) {
      setItems(cur => (cur ? [...cur, item] : cur));
      toast((e as Error).message);
    }
  }

  // Finish off every rejected item in one go (as shown, with chips applied), with one Undo.
  async function dropAll(rows: FeedItem[]) {
    const ids = new Set(rows.map(r => r.id));
    setItems(cur => cur?.filter(i => !ids.has(i.id)) ?? null);
    const results = await Promise.allSettled(rows.map(r => setItemStatus(r.id, 'dropped')));
    const done = rows.filter((_, k) => results[k].status === 'fulfilled');
    const failed = rows.filter((_, k) => results[k].status === 'rejected');
    if (failed.length) setItems(cur => (cur ? [...cur, ...failed] : cur));
    toast(failed.length ? `Dropped ${done.length}, ${failed.length} failed` : `Dropped ${done.length}`, done.length ? {
      label: 'Undo',
      run: async () => {
        await Promise.allSettled(done.map(r => setItemStatus(r.id, 'active')));
        void load();
      },
    } : undefined);
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="title">List</h1>
        <div className="head-actions">
          <Link className="btn btn-sm" to="/archive">Archive</Link>
          <AddButton onAdded={load} />
        </div>
      </header>

      {/* No partner yet: nothing gets reviewed until someone joins (CONTRACTS v1.8). */}
      {member.role === 'adder' && !partner && code && (
        <div className="banner" role="status">
          <span>Verdict needs a reviewer. Send them your code: <strong>{code}</strong></span>
          <button className="btn btn-sm" onClick={() => void shareInvite(code)}>Share</button>
        </div>
      )}
      <UploadStatus onSettled={load} reading={reading} />
      <PushBanner />

      {(stores.length > 1 || cats.length > 1) && (
        <div className="filter-chips">
          {stores.length > 1 && stores.map(s => (
            <button key={s} className={`chip ${store === s ? 'on' : ''}`} onClick={() => setStore(store === s ? null : s)}>
              {storeLabel(s)}
            </button>
          ))}
          {cats.length > 1 && cats.map(c => (
            <button key={c} className={`chip ${category === c ? 'on' : ''}`} onClick={() => setCategory(category === c ? null : c)}>
              {categoryLabel(c)}
            </button>
          ))}
        </div>
      )}

      {error ? <ErrorState message={error} onRetry={load} />
        : !items ? <Spinner />
        : items.length === 0 ? (
          <div className="empty">
            <p>Nothing saved yet.</p>
            <p className="muted small">Take screenshots while you shop, then tap <strong>+ Add</strong> to pick them from Photos.</p>
            <AddButton onAdded={load} label="+ Add screenshots" className="btn btn-primary btn-lg empty-add" />
          </div>
        ) : GROUPS.map(g => {
          const rows = shown.filter(i => itemVerdict(i, reviewer) === g.v);
          if (!rows.length) return null;
          return (
            <section key={g.v} className="group">
              <div className="group-head">
                <h2>{g.label} <span className="muted">{rows.length}</span></h2>
                {g.v === 'no' && <button className="btn btn-sm btn-quiet" onClick={() => dropAll(rows)}>Drop all {rows.length}</button>}
              </div>
              <ul className="rows">
                {rows.map(i => (
                  <Row
                    key={i.id} item={i} src={getUrl(i.thumb_path)}
                    onOpen={() => openReel({ kind: 'verdict', verdict: g.v }, i.id, rows.map(r => r.id), g.label)}
                    onArchive={status => archive(i, status)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
    </div>
  );
}

function Row({ item: i, src, onOpen, onArchive }: {
  item: FeedItem; src: string | undefined; onOpen: () => void; onArchive: (s: ItemStatus) => void;
}) {
  const progress = useItemProgress(i);
  return (
    <li className="row">
      <button className="row-main" onClick={onOpen}>
        <span className="thumb-wrap">
          <Thumb src={src} />
          {progress && <StageBar stage={progress.stage} leaving={progress.leaving} />}
        </span>
        <span className="row-text">
          <span className="row-title">{itemTitle(i.brand, i.product_name)}</span>
          <span className="muted small">
            {progress && !progress.leaving ? progress.label
              : [formatPrice(i.price_inr), itemStoreName(i)].filter(Boolean).join(' · ') || ' '}
          </span>
        </span>
      </button>
      <div className="row-actions">
        <button className="btn btn-sm" onClick={() => onArchive('bought')}>Bought</button>
        <button className="btn btn-sm btn-quiet" onClick={() => onArchive('dropped')}>Drop</button>
      </div>
    </li>
  );
}

export function Thumb({ src }: { src: string | undefined }) {
  return <span className="thumb">{src && <img src={src} alt="" loading="lazy" />}</span>;
}
