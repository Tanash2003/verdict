import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { STORES } from '../../shared/stores.ts';
import type { FeedFilter, FeedItem, ItemStatus, Shortlist } from '../../shared/types.ts';
import { categoryLabel, decodeFilter, feedHref } from '../../ui/format.ts';
import { goBack, navigate, useLocation } from '../../ui/router.tsx';
import { Sheet } from '../../ui/Sheet.tsx';
import { UploadStatus } from '../../ui/UploadStatus.tsx';
import { ErrorState, Spinner } from '../../ui/States.tsx';
import { toast } from '../../ui/toast.tsx';
import { inProgress, usePollWhile } from '../../ui/progress.tsx';
import { orderByIds, readReelState } from '../list/reel.ts';
import { PushBanner } from '../push/PushBanner.tsx';
import { useSession } from '../session/session.tsx';
import { getFeed, getItem, listShortlists, restoreItem, setItemStatus } from './api.ts';
import { ItemCard } from './ItemCard.tsx';
import { useSignedUrls } from './signedUrls.ts';

const fullPath = (i: FeedItem) => i.image_path ?? i.thumb_path;

export function Feed() {
  const { search } = useLocation();
  const { member, members, userId } = useSession();
  const filter: FeedFilter = decodeFilter(search.get('filter'))
    ?? (member.role === 'reviewer' ? { kind: 'unreviewed' } : { kind: 'all' });
  const filterKey = JSON.stringify(filter);
  // Opened from a List group or the Archive: start at that item, scoped to the list's own order.
  const start = search.get('start');
  const fromList = !!start;
  const pendingStart = useRef<string | null>(null);

  const [items, setItems] = useState<FeedItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [shortlistName, setShortlistName] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError(null);
    setItems(null);
    try {
      const fetched = await getFeed(JSON.parse(filterKey) as FeedFilter);
      const reel = start ? readReelState() : null;
      const list = reel ? orderByIds(fetched, reel.ids) : fetched;
      const at = start ? Math.max(0, list.findIndex(i => i.id === start)) : 0;
      pendingStart.current = String(at);
      setIndex(at);
      setItems(list);
    } catch (e) { setError((e as Error).message); }
  }, [filterKey, start]);

  // Jump to the starting card once the reel has rendered.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !items || pendingStart.current == null) return;
    el.scrollTop = Number(pendingStart.current) * el.clientHeight;
    pendingStart.current = null;
  }, [items]);

  useEffect(() => { void load(); }, [load]);

  // Coming back to the app: append anything new without disturbing the current card.
  useEffect(() => {
    const onVis = async () => {
      if (document.visibilityState !== 'visible' || fromList) return;
      try {
        const fresh = await getFeed(JSON.parse(filterKey) as FeedFilter);
        setItems(cur => {
          if (!cur) return fresh;
          const have = new Set(cur.map(i => i.id));
          const added = fresh.filter(i => !have.has(i.id));
          return added.length ? [...cur, ...added] : cur;
        });
      } catch { /* keep what we have */ }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [filterKey, fromList]);

  useEffect(() => {
    const f = JSON.parse(filterKey) as FeedFilter;
    if (f.kind !== 'shortlist') return;
    listShortlists().then(ls => setShortlistName(ls.find(s => s.id === f.shortlistId)?.name ?? 'Shortlist'), () => {});
  }, [filterKey]);

  // Full images only for the current card and the next two (CONTRACTS §7).
  const window3 = (items ?? []).slice(index, index + 3).map(fullPath);
  const getUrl = useSignedUrls(window3);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const i = Math.round(el.scrollTop / el.clientHeight);
    if (i !== index) setIndex(i);
  };

  // Cards still being read fill in their brand, price and link as the pipeline finishes.
  // Only the pipeline's fields are merged, so a review being saved at the same moment is untouched.
  const busyIds = (items ?? []).filter(inProgress).slice(0, 10).map(i => i.id);
  usePollWhile(busyIds.length > 0, () => {
    void Promise.all(busyIds.map(id => getItem(id).catch(() => null))).then(fresh => {
      const byId = new Map(fresh.filter((f): f is FeedItem => !!f).map(f => [f.id, f]));
      setItems(cur => cur?.map(i => {
        const f = byId.get(i.id);
        return f ? { ...i, ...pipelineFields(f) } : i;
      }) ?? null);
    });
  });

  const update = (next: FeedItem) => setItems(cur => cur?.map(i => (i.id === next.id ? next : i)) ?? null);

  // Bought / Drop / Restore for the current card when browsing a List group or the Archive.
  const current = items?.[index];
  async function setStatus(it: FeedItem, status: ItemStatus) {
    const restoring = status === 'active';
    update(restoring ? { ...it, status, archived_at: null, reviews: [] } : { ...it, status });
    try {
      if (restoring) { await restoreItem(it.id); toast('Back in the list as Pending'); return; }
      await setItemStatus(it.id, status);
      toast(status === 'bought' ? 'Marked bought' : 'Dropped', {
        label: 'Undo',
        run: async () => {
          try { await setItemStatus(it.id, 'active'); update(it); }
          catch (e) { toast((e as Error).message); }
        },
      });
    } catch (e) { update(it); toast((e as Error).message); }
  }

  const label = fromList ? readReelState()?.label ?? filterLabel(filter, shortlistName) : filterLabel(filter, shortlistName);
  const total = items?.length ?? 0;
  const reviewedHere = items?.filter(i => i.reviews.some(r => r.reviewer_id === userId)).length ?? 0;

  return (
    <div className="feed">
      <header className="feed-top">
        {fromList ? (
          <button className="pill" onClick={() => goBack('/list')}>‹ {label}</button>
        ) : (
          <button className="pill" onClick={() => setFilterOpen(true)} aria-haspopup="dialog">
            {label} <span aria-hidden>▾</span>
          </button>
        )}
        {fromList && current ? (
          current.status === 'active' ? (
            <span className="pill-group">
              <button className="pill" onClick={() => setStatus(current, 'bought')}>Bought</button>
              <button className="pill" onClick={() => setStatus(current, 'dropped')}>Drop</button>
            </span>
          ) : (
            <span className="pill-group">
              <span className="pill pill-quiet">{current.status === 'bought' ? 'Bought' : 'Dropped'}</span>
              <button className="pill" onClick={() => setStatus(current, 'active')}>Restore</button>
            </span>
          )
        ) : items && total > 0 && index < total && (
          <span className="pill pill-quiet">
            {filter.kind === 'unreviewed' ? `${total - reviewedHere} left` : `${index + 1} / ${total}`}
          </span>
        )}
      </header>

      <div className="feed-banners">
        <UploadStatus />
        <PushBanner />
      </div>

      {error ? <ErrorState message={error} onRetry={load} />
        : !items ? <Spinner />
        : (
          <div className="reel" ref={scroller} onScroll={onScroll}>
            {items.map((it, i) => (
              <div className="reel-slot" key={it.id}>
                {Math.abs(i - index) <= 3 && (
                  <ItemCard
                    item={it} src={getUrl(fullPath(it))} userId={userId} members={members}
                    spaceId={member.space_id} onChange={update}
                  />
                )}
              </div>
            ))}
            <div className="reel-slot">
              <EndCard filter={filter} empty={total === 0} fromList={fromList} />
            </div>
          </div>
        )}

      <FilterSheet open={filterOpen} onClose={() => setFilterOpen(false)} current={filterKey} />
    </div>
  );
}

function pipelineFields(f: FeedItem): Partial<FeedItem> {
  const { brand, product_name, price_inr, store, category, link_url, link_suggested, clean_image_path,
    extraction_status, link_status, og_status, dedupe_status } = f;
  return { brand, product_name, price_inr, store, category, link_url, link_suggested, clean_image_path,
    extraction_status, link_status, og_status, dedupe_status };
}

function EndCard({ filter, empty, fromList }: { filter: FeedFilter; empty: boolean; fromList: boolean }) {
  if (fromList) {
    return (
      <div className="end-card">
        <h2>That’s everything</h2>
        <button className="btn" onClick={() => goBack('/list')}>Back</button>
      </div>
    );
  }
  if (filter.kind === 'unreviewed') {
    return (
      <div className="end-card">
        <div className="end-mark" aria-hidden>✓</div>
        <h2>All caught up</h2>
        <p className="muted">New things show up here as they’re added.</p>
        <button className="btn" onClick={() => navigate(feedHref({ kind: 'all' }), { replace: true })}>See everything</button>
      </div>
    );
  }
  return (
    <div className="end-card">
      <h2>{empty ? 'Nothing here yet' : 'That’s everything'}</h2>
      <button className="btn" onClick={() => navigate('/feed')}>Back to default feed</button>
    </div>
  );
}

function filterLabel(f: FeedFilter, shortlistName: string | null): string {
  switch (f.kind) {
    case 'unreviewed': return 'To review';
    case 'all': return 'Everything';
    case 'shortlist': return shortlistName ?? 'Shortlist';
    case 'store': return STORES[f.store]?.label ?? 'Store';
    case 'category': return categoryLabel(f.category);
    case 'verdict': return f.verdict === 'yes' ? 'Approved' : f.verdict === 'no' ? 'Rejected' : 'Pending';
    case 'archive': return 'Archive';
  }
}

function FilterSheet({ open, onClose, current }: { open: boolean; onClose: () => void; current: string }) {
  const [lists, setLists] = useState<Shortlist[]>([]);
  useEffect(() => { if (open) listShortlists().then(setLists, () => setLists([])); }, [open]);

  const options: { f: FeedFilter; label: string }[] = [
    { f: { kind: 'unreviewed' }, label: 'To review' },
    { f: { kind: 'all' }, label: 'Everything' },
    { f: { kind: 'verdict', verdict: 'yes' }, label: 'Approved' },
    { f: { kind: 'verdict', verdict: 'no' }, label: 'Rejected' },
    { f: { kind: 'verdict', verdict: 'pending' }, label: 'Pending' },
    ...lists.map(s => ({ f: { kind: 'shortlist', shortlistId: s.id } as FeedFilter, label: s.name })),
  ];

  return (
    <Sheet open={open} onClose={onClose} title="Show">
      {options.map(o => {
        const on = JSON.stringify(o.f) === current;
        return (
          <button key={JSON.stringify(o.f)} className="sheet-row" aria-pressed={on}
            onClick={() => { onClose(); navigate(feedHref(o.f), { replace: true }); }}>
            <span>{o.label}</span>
            <span className={`check ${on ? 'on' : ''}`} aria-hidden>✓</span>
          </button>
        );
      })}
    </Sheet>
  );
}
