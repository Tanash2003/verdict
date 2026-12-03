import { useEffect, useState } from 'react';
import { supabase } from '../../shared/supabase.ts';
import { navigate } from '../../ui/router.tsx';
import { toast } from '../../ui/toast.tsx';
import { isStandalone } from '../push/push.ts';
import { NotifyControl } from '../push/NotifyControl.tsx';
import { useSession } from '../session/session.tsx';

export function usePairingCode(spaceId: string) {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    supabase.from('spaces').select('pairing_code').eq('id', spaceId).maybeSingle()
      .then(({ data }) => setCode((data as { pairing_code: string } | null)?.pairing_code ?? null));
  }, [spaceId]);
  return code;
}

export function Pair() {
  const { member, partner, refresh } = useSession();
  const code = usePairingCode(member.space_id);
  const installed = isStandalone();

  // Wait for the partner to join.
  useEffect(() => {
    if (partner) return;
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [partner, refresh]);

  async function share() {
    if (!code) return;
    const text = `Join me on Verdict. Open this on your iPhone in Safari, add it to your Home Screen, and use code ${code}: ${location.origin}/?code=${code}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); toast('Invite copied'); }
    } catch { /* cancelled */ }
  }

  return (
    <div className="page page-narrow">
      <h1 className="title">Hi {member.display_name}</h1>

      <section className="card-section">
        <p className="step-no">1 · Pair</p>
        {partner ? (
          <p>You’re paired with <strong>{partner.display_name}</strong>.</p>
        ) : (
          <>
            <p>Send this code to your partner. They choose “I have a code”.</p>
            <button className="pair-code" onClick={share} aria-label="Share pairing code">
              {code ?? '······'}
            </button>
            <p className="muted small center">Waiting for them to join…</p>
          </>
        )}
      </section>

      {!installed && (
        <section className="card-section">
          <p className="step-no">2 · Add to Home Screen</p>
          <ol className="steps">
            <li>Tap <strong>Share</strong> <ShareGlyph /> in Safari’s toolbar.</li>
            <li>Scroll and tap <strong>Add to Home Screen</strong>.</li>
            <li>Open <strong>Verdict</strong> from your Home Screen and come back here.</li>
          </ol>
        </section>
      )}

      <section className="card-section">
        <p className="step-no">{installed ? 2 : 3} · Notifications</p>
        <p className="muted small">
          {member.role === 'reviewer'
            ? 'One nudge when new things are waiting, never one per item.'
            : 'One nudge when everything has been reviewed.'}
        </p>
        <NotifyControl variant="button" />
      </section>

      <button className="btn btn-lg" onClick={() => navigate('/', { replace: true })}>
        {installed ? 'Done' : 'Skip for now'}
      </button>
    </div>
  );
}

function ShareGlyph() {
  return (
    <svg className="inline-glyph" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 3v12M8 7l4-4 4 4M6 11v9h12v-9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
