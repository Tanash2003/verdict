import { useCallback, useEffect, useState } from 'react';
import type { FeedItem, ItemStatus } from '../../shared/types.ts';
import { goBack, navigate, useLocation } from '../../ui/router.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { toast } from '../../ui/toast.tsx';
import { getItem, restoreItem, setItemStatus } from '../feed/api.ts';
import { ItemCard } from '../feed/ItemCard.tsx';
import { useSignedUrls } from '../feed/signedUrls.ts';
import { useSession } from '../session/session.tsx';

export function ItemPage({ id }: { id: string }) {
  const { userId, members, member } = useSession();
  const [item, setItem] = useState<FeedItem | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const { search } = useLocation();
  // Only a comment notification (?comments=1) opens the thread; the card always shows first otherwise.
  const [openComments] = useState(() => search.get('comments') === '1');
  useEffect(() => {
    if (openComments) navigate(`/item/${id}`, { replace: true });
  }, [openComments, id]);

  const load = useCallback(async () => {
    setError(null);
    try { setItem(await getItem(id)); }
    catch (e) { setError((e as Error).message); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  // Archived items lose the full image after 30 days; fall back to the thumbnail.
  const path = item ? item.image_path ?? item.thumb_path : null;
  const getUrl = useSignedUrls([path]);

  async function setStatus(status: ItemStatus) {
    if (!item) return;
    const prev = item;
    const restoring = status === 'active';
    setItem(restoring ? { ...item, status, archived_at: null, reviews: [] } : { ...item, status });
    try {
      if (restoring) { await restoreItem(item.id); toast('Back in the list as Pending'); return; }
      await setItemStatus(item.id, status);
      toast(status === 'bought' ? 'Marked bought' : 'Dropped', {
        label: 'Undo',
        run: async () => {
          try { await setItemStatus(prev.id, 'active'); setItem(prev); }
          catch (e) { toast((e as Error).message); }
        },
      });
    } catch (e) { setItem(prev); toast((e as Error).message); }
  }

  return (
    <div className="feed">
      <header className="feed-top">
        <button className="pill" onClick={() => goBack('/')}>‹ Back</button>
        {item && (item.status === 'active' ? (
          <span className="pill-group">
            <button className="pill" onClick={() => setStatus('bought')}>Bought</button>
            <button className="pill" onClick={() => setStatus('dropped')}>Drop</button>
          </span>
        ) : (
          <span className="pill-group">
            <span className="pill pill-quiet">{item.status === 'bought' ? 'Bought' : 'Dropped'}</span>
            <button className="pill" onClick={() => setStatus('active')}>Restore</button>
          </span>
        ))}
      </header>
      {error ? <ErrorState message={error} onRetry={load} />
        : item === undefined ? <Spinner />
        : item === null ? <ErrorState message="This item doesn’t exist any more." />
        : (
          <div className="reel single">
            <div className="reel-slot">
              <ItemCard item={item} src={getUrl(path)} userId={userId} members={members} spaceId={member.space_id} onChange={setItem}
                openComments={openComments} />
            </div>
          </div>
        )}
    </div>
  );
}
