import { useState } from 'react';
import { openLink } from '../../shared/stores.ts';
import { REASON_CHIPS, type FeedItem, type Member, type ReasonChip, type Review, type Verdict } from '../../shared/types.ts';
import { Sheet } from '../../ui/Sheet.tsx';
import { formatPrice, storeLabel } from '../../ui/format.ts';
import { toast } from '../../ui/toast.tsx';
import { ShortlistSheet } from '../shortlists/ShortlistSheet.tsx';
import { confirmSuggestedLink, saveReview } from './api.ts';

const CHIPS = Object.entries(REASON_CHIPS) as [ReasonChip, string][];
// A chip tapped before Yes/No implies the verdict, so one tap can be a whole review.
const chipVerdict = (c: ReasonChip): Verdict => (c === 'buy_it' ? 'yes' : 'no');

interface Props {
  item: FeedItem;
  src: string | undefined;
  userId: string;
  members: Member[];
  spaceId: string;
  onChange: (item: FeedItem) => void;
}

export function ItemCard({ item, src, userId, members, spaceId, onChange }: Props) {
  const [sheet, setSheet] = useState<null | 'shortlist' | 'link' | 'comment'>(null);
  const mine = item.reviews.find(r => r.reviewer_id === userId);
  const others = item.reviews.filter(r => r.reviewer_id !== userId);

  async function review(patch: Partial<Pick<Review, 'verdict' | 'reasons' | 'comment'>>) {
    const verdict = patch.verdict ?? mine?.verdict;
    if (!verdict) return;
    const next = { verdict, reasons: patch.reasons ?? mine?.reasons ?? [], comment: patch.comment !== undefined ? patch.comment : mine?.comment ?? null };
    const optimistic: Review = {
      id: mine?.id ?? 'pending', item_id: item.id, reviewer_id: userId, created_at: mine?.created_at ?? new Date().toISOString(),
      updated_at: new Date().toISOString(), ...next,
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

  function toggleChip(c: ReasonChip) {
    const reasons = mine?.reasons ?? [];
    const on = !reasons.includes(c);
    void review({
      verdict: mine?.verdict ?? chipVerdict(c),
      reasons: on ? [...reasons, c] : reasons.filter(x => x !== c),
    });
  }

  // "Open in app": link_url, then confirmed suggestion, then store search (CONTRACTS §6).
  const direct = openLink(item);
  const needsCheck = !item.link_url && !!item.link_suggested && !item.link_confirmed;
  const searchUrl = openLink({ ...item, link_suggested: null });

  const price = formatPrice(item.price_inr);
  const store = storeLabel(item.store);
  const meta = [item.brand, store && store.toLowerCase() !== item.brand?.toLowerCase() ? store : null].filter(Boolean).join(' · ');

  return (
    <article className="reel-card">
      <div className="reel-media">
        {src ? <img src={src} alt={item.product_name ?? 'Screenshot'} decoding="async" draggable={false} />
          : <div className="reel-placeholder" />}
      </div>

      <div className="reel-panel">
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
              <strong>{who}:</strong> {bits.join(' · ')}{r.comment ? ` — “${r.comment}”` : ''}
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
          <button className={`verdict no ${mine?.verdict === 'no' ? 'on' : ''}`} onClick={() => review({ verdict: 'no' })}>No</button>
          <button className={`verdict yes ${mine?.verdict === 'yes' ? 'on' : ''}`} onClick={() => review({ verdict: 'yes' })}>Yes</button>
        </div>

        <div className="tool-row">
          {needsCheck ? (
            <button className="tool" onClick={() => setSheet('link')}>Open in app</button>
          ) : direct ? (
            <a className="tool" href={direct} target="_blank" rel="noopener noreferrer">Open in app</a>
          ) : <span className="tool disabled">Open in app</span>}
          <button className={`tool ${item.shortlist_ids.length ? 'on' : ''}`} onClick={() => setSheet('shortlist')}>
            {item.shortlist_ids.length ? 'Shortlisted' : 'Shortlist'}
          </button>
          <button className={`tool ${mine?.comment ? 'on' : ''}`} disabled={!mine} onClick={() => setSheet('comment')}>
            {mine?.comment ? 'Comment ✓' : 'Comment'}
          </button>
        </div>
      </div>

      <ShortlistSheet
        open={sheet === 'shortlist'} onClose={() => setSheet(null)} itemId={item.id} spaceId={spaceId}
        selected={item.shortlist_ids} onChange={ids => onChange({ ...item, shortlist_ids: ids })}
      />

      <Sheet open={sheet === 'link'} onClose={() => setSheet(null)} title="Is this the right product?">
        <p className="muted small pad break">{item.link_suggested}</p>
        <a
          className="btn btn-primary btn-lg" href={item.link_suggested ?? undefined} target="_blank" rel="noopener noreferrer"
          onClick={() => {
            setSheet(null);
            onChange({ ...item, link_confirmed: true });
            confirmSuggestedLink(item.id).catch(e => toast((e as Error).message));
          }}
        >Yes, open it</a>
        {searchUrl && (
          <a className="btn btn-lg" href={searchUrl} target="_blank" rel="noopener noreferrer" onClick={() => setSheet(null)}>
            No, search {store ?? 'the web'} instead
          </a>
        )}
      </Sheet>

      {sheet === 'comment' && (
        <CommentSheet
          initial={mine?.comment ?? ''} onClose={() => setSheet(null)}
          onSave={c => { setSheet(null); void review({ comment: c.trim() || null }); }}
        />
      )}
    </article>
  );
}

function CommentSheet({ initial, onSave, onClose }: { initial: string; onSave: (c: string) => void; onClose: () => void }) {
  const [text, setText] = useState(initial);
  return (
    <Sheet open onClose={onClose} title="Comment">
      <textarea className="textarea" rows={3} autoFocus value={text} maxLength={500}
        onChange={e => setText(e.target.value)} placeholder="Optional note" />
      <button className="btn btn-primary btn-lg" onClick={() => onSave(text)}>Save</button>
    </Sheet>
  );
}
