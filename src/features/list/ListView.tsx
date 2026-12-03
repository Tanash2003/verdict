import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Category, FeedItem, ItemStatus, StoreId, Verdict } from '../../shared/types.ts';
import { AddButton } from '../../ui/AddButton.tsx';
import { UploadStatus } from '../../ui/UploadStatus.tsx';
import { categoryLabel, feedHref, formatPrice, storeLabel } from '../../ui/format.ts';
import { Link } from '../../ui/router.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { toast } from '../../ui/toast.tsx';
import { getFeed, itemVerdict, setItemStatus } from '../feed/api.ts';
import { useSignedUrls } from '../feed/signedUrls.ts';
import { PushBanner } from '../push/PushBanner.tsx';
import { useSession } from '../session/session.tsx';

const GROUPS: { v: Verdict | 'pending'; label: string }[] = [
  { v: 'yes', label: 'Approved' },
  { v: 'pending', label: 'Pending' },
  { v: 'no', label: 'Rejected' },
];

export function ListView() {
  const { reviewer } = useSession();
  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [store, setStore] = useState<StoreId | null>(null);
  const [category, setCategory] = useState<Category | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try { setItems(await getFeed({ kind: 'all' })); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);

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

  return (
    <div className="page">
      <header className="page-head">
        <h1 className="title">List</h1>
        <div className="head-actions">
          <Link className="btn btn-sm" to="/archive">Archive</Link>
          <AddButton onAdded={load} />
        </div>
      </header>

      <UploadStatus onSettled={load} />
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
            <p className="muted small">Take screenshots, tap Share, then “Add to Verdict”.</p>
          </div>
        ) : GROUPS.map(g => {
          const rows = shown.filter(i => itemVerdict(i, reviewer) === g.v);
          if (!rows.length) return null;
          return (
            <section key={g.v} className="group">
              <div className="group-head">
                <h2>{g.label} <span className="muted">{rows.length}</span></h2>
                <Link className="btn-link" to={feedHref({ kind: 'verdict', verdict: g.v })}>View as reel</Link>
              </div>
              <ul className="rows">
                {rows.map(i => (
                  <li key={i.id} className="row">
                    <Link to={`/item/${i.id}`} className="row-main">
                      <Thumb src={getUrl(i.thumb_path)} />
                      <span className="row-text">
                        <span className="row-title">{i.brand ?? i.product_name ?? 'Saved item'}</span>
                        <span className="muted small">
                          {[formatPrice(i.price_inr), storeLabel(i.store)].filter(Boolean).join(' · ') || ' '}
                        </span>
                      </span>
                    </Link>
                    <div className="row-actions">
                      <button className="btn btn-sm" onClick={() => archive(i, 'bought')}>Bought</button>
                      <button className="btn btn-sm btn-quiet" onClick={() => archive(i, 'dropped')}>Drop</button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
    </div>
  );
}

export function Thumb({ src }: { src: string | undefined }) {
  return <span className="thumb">{src && <img src={src} alt="" loading="lazy" />}</span>;
}
