import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import type { FeedItem } from '../../shared/types.ts';
import { formatPrice, shortDate, itemTitle } from '../../ui/format.ts';
import { goBack } from '../../ui/router.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { getFeed } from '../feed/api.ts';
import { useSignedUrls } from '../feed/signedUrls.ts';
import { Thumb } from './ListView.tsx';
import { openReel, restoreScroll } from './reel.ts';

let memo: FeedItem[] | null = null;

export function Archive() {
  const [items, setItems] = useState<FeedItem[] | null>(memo);
  useEffect(() => { memo = items; }, [items]);
  useLayoutEffect(() => { restoreScroll('/archive'); }, []);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setItems(await getFeed({ kind: 'archive' })); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const getUrl = useSignedUrls((items ?? []).map(i => i.thumb_path));

  return (
    <div className="page">
      <header>
        <button className="btn-link back" onClick={() => goBack('/list')}>‹ List</button>
        <h1 className="title">Archive</h1>
      </header>
      {error ? <ErrorState message={error} onRetry={load} />
        : !items ? <Spinner />
        : items.length === 0 ? <div className="empty"><p className="muted">Bought and dropped things land here.</p></div>
        : (
          <ul className="grid">
            {items.map(i => (
              <li key={i.id}>
                <button className="grid-cell" onClick={() => openReel({ kind: 'archive' }, i.id, items.map(x => x.id), 'Archive')}>
                  <Thumb src={getUrl(i.thumb_path)} />
                  <span className={`badge ${i.status}`}>{i.status === 'bought' ? 'Bought' : 'Dropped'}</span>
                  <span className="small">{itemTitle(i.brand, i.product_name)}</span>
                  <span className="muted small">
                    {[formatPrice(i.price_inr), i.archived_at && shortDate(i.archived_at)].filter(Boolean).join(' · ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}
