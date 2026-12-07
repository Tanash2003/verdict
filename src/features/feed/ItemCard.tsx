import { useState } from 'react';
import { openLink } from '../../shared/stores.ts';
import { REASON_CHIPS, type FeedItem, type Member, type ReasonChip, type Review, type Verdict } from '../../shared/types.ts';
import { commentCountLabel, formatPrice, itemStoreName } from '../../ui/format.ts';
import { toast } from '../../ui/toast.tsx';
import { inProgress, itemStage } from '../../ui/progress.tsx';
import { CommentThread } from '../comments/CommentThread.tsx';
import { ShortlistSheet } from '../shortlists/ShortlistSheet.tsx';
import { deleteReview, saveReview } from './api.ts';

// "Buy it" is no longer offered (it meant the same as Yes); old reviews that have it still display it.
const CHIPS = (Object.entries(REASON_CHIPS) as [ReasonChip, string][]).filter(([k]) => k !== 'buy_it');
// A chip tapped before Yes/No implies the verdict, so one tap can be a whole review.
const chipVerdict = (c: ReasonChip): Verdict => (c === 'buy_it' ? 'yes' : 'no');

interface Props {
  item: FeedItem;
  src: string | undefined;
  userId: string;
  members: Member[];
  spaceId: string;
  onChange: (item: FeedItem) => void;
  /** Open the comment thread on mount (item page with an existing thread). */
  openComments?: boolean;
}

export function ItemCard({ item, src, userId, members, spaceId, onChange, openComments = false }: Props) {
  const [sheet, setSheet] = useState<null | 'shortlist' | 'comment'>(openComments ? 'comment' : null);
  const mine = item.reviews.find(r => r.reviewer_id === userId);
  const others = item.reviews.filter(r => r.reviewer_id !== userId);

  async function review(patch: Partial<Pick<Review, 'verdict' | 'reasons'>>) {
    const verdict = patch.verdict ?? mine?.verdict;
    if (!verdict) return;
    const next = { verdict, reasons: patch.reasons ?? mine?.reasons ?? [] };
    const optimistic: Review = {
      id: mine?.id ?? 'pending', item_id: item.id, reviewer_id: userId, created_at: mine?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(), comment: null, ...next,
    };
    const without = item.reviews.filter(r => r.reviewer_id !== userId);
    onChange({ ...item, reviews: [...without, optimistic] });
    try {
      const saved = await saveReview(item.id, userId, next);
      onChange({ ...item, reviews: [...without, saved] });
    } catch (e) {
      onChange(item);
      toast(`Couldn’t save: ${(e as Error).message}`);
    }
  }

  // Tapping the selected Yes/No again clears the review (its chips go with it; comments are separate).
  async function tapVerdict(v: Verdict) {
    if (mine?.verdict !== v) return review({ verdict: v });
    const without = item.reviews.filter(r => r.reviewer_id !== userId);
    onChange({ ...item, reviews: without });
    try { await deleteReview(item.id, userId); }
    catch (e) { onChange(item); toast(`Couldn’t clear: ${(e as Error).message}`); }
  }

  function toggleChip(c: ReasonChip) {
    const reasons = mine?.reasons ?? [];
    const on = !reasons.includes(c);
    void review({
      verdict: mine?.verdict ?? chipVerdict(c),
      reasons: on ? [...reasons, c] : reasons.filter(x => x !== c),
    });
  }

  // "Open in app": link_url, then link_suggested, then store search (CONTRACTS v1.2).
  const direct = openLink(item);
  // A search (no product link) says so: "Find on Myntra" rather than promising the product page.
  const isSearch = !item.link_url && !item.link_suggested;
  const storeName = itemStoreName(item);
  const linkLabel = isSearch ? (storeName ? `Find on ${storeName}` : 'Find online') : 'Open in app';

  const price = formatPrice(item.price_inr);
  const store = storeName;
  const meta = [item.brand, store && store.toLowerCase() !== item.brand?.toLowerCase() ? store : null].filter(Boolean).join(' · ');

  return (
    <article className="reel-card">
      <div className="reel-media">
        {src ? <img src={src} alt={item.product_name ?? 'Screenshot'} decoding="async" draggable={false} />
          : <div className="reel-placeholder" />}
      </div>

      <div className="reel-panel">
        {inProgress(item) && itemStage(item) === 'reading' && <p className="reel-reading">Reading details…</p>}
        {(price || meta) && (
          <p className="reel-meta">
            {price && <strong>{price}</strong>}
            {price && meta && <span className="dot">·</span>}
            {meta && <span>{meta}</span>}
          </p>
        )}

        {others.map(r => {
          const who = members.find(m => m.user_id === r.reviewer_id)?.display_name ?? 'Partner';
          const bits = [r.verdict === 'yes' ? 'Yes' : 'No', ...(r.reasons ?? []).map(x => REASON_CHIPS[x])];
          return (
            <p key={r.id} className={`partner-review ${r.verdict}`}>
              <strong>{who}:</strong> {bits.join(' · ')}
            </p>
          );
        })}

        <div className="chips" role="group" aria-label="Reasons">
          {CHIPS.map(([k, label]) => (
            <button key={k} className={`chip ${mine?.reasons?.includes(k) ? 'on' : ''}`} onClick={() => toggleChip(k)}>
              {label}
            </button>
          ))}
        </div>

        <div className="verdict-row">
          <button className={`verdict no ${mine?.verdict === 'no' ? 'on' : ''}`} onClick={() => tapVerdict('no')} aria-pressed={mine?.verdict === 'no'}>No</button>
          <button className={`verdict yes ${mine?.verdict === 'yes' ? 'on' : ''}`} onClick={() => tapVerdict('yes')} aria-pressed={mine?.verdict === 'yes'}>Yes</button>
        </div>

        <div className="tool-row">
          {direct ? (
            <a className="tool" href={direct} target="_blank" rel="noopener noreferrer">{linkLabel}</a>
          ) : <span className="tool disabled">Finding details…</span>}
          <button className={`tool ${item.shortlist_ids.length ? 'on' : ''}`} onClick={() => setSheet('shortlist')}>
            {item.shortlist_ids.length ? 'Shortlisted' : 'Shortlist'}
          </button>
          <button className={`tool ${item.comment_count ? 'on' : ''}`} onClick={() => setSheet('comment')}>
            {commentCountLabel(item.comment_count ?? 0)}
          </button>
        </div>
      </div>

      <ShortlistSheet
        open={sheet === 'shortlist'} onClose={() => setSheet(null)} itemId={item.id} spaceId={spaceId}
        selected={item.shortlist_ids} onChange={ids => onChange({ ...item, shortlist_ids: ids })}
      />

      {sheet === 'comment' && (
        <CommentThread
          itemId={item.id} userId={userId} members={members} onClose={() => setSheet(null)}
          onCount={(n, lastAt) => {
            if (n !== item.comment_count || lastAt !== item.last_comment_at) {
              onChange({ ...item, comment_count: n, last_comment_at: lastAt });
            }
          }}
        />
      )}
    </article>
  );
}
