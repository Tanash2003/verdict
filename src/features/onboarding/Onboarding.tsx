import { useState, type FormEvent } from 'react';
import { supabase } from '../../shared/supabase.ts';
import type { CreateSpaceResult, JoinSpaceResult, MemberRole } from '../../shared/types.ts';
import { navigate } from '../../ui/router.tsx';
import { ensureSignedIn, useSessionState } from '../session/session.tsx';

type Mode = 'choose' | 'create' | 'join';

const one = <T,>(d: T | T[]): T => (Array.isArray(d) ? d[0] : d);

function friendly(msg: string) {
  if (msg.includes('bad_code')) return 'That code doesn’t match a space. Check it and try again.';
  if (msg.includes('space_full')) return 'That space already has two people.';
  if (msg.includes('already_member')) return 'You’re already in a space. Reopen the app.';
  if (msg.includes('invalid_display_name')) return 'Pick a name between 1 and 40 characters.';
  if (/anonymous/i.test(msg)) return 'Sign-in is switched off on the server.';
  return msg;
}

export function Onboarding() {
  const { refresh } = useSessionState();
  const [name, setName] = useState('');
  // A pairing link (/?code=ABC234) opens straight on "I have a code" with the code filled in.
  const [linkCode] = useState(() => (new URLSearchParams(location.search).get('code') ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6));
  const [mode, setMode] = useState<Mode>(linkCode.length === 6 ? 'join' : 'choose');
  const [code, setCode] = useState(linkCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameOk = name.trim().length > 0;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try { await fn(); }
    catch (e) { setError(friendly((e as Error).message)); }
    finally { setBusy(false); }
  }

  const create = (role: MemberRole) => run(async () => {
    await ensureSignedIn();
    const { data, error } = await supabase.rpc('create_space', { p_display_name: name.trim(), p_role: role });
    if (error) throw new Error(error.message);
    one(data as CreateSpaceResult | CreateSpaceResult[]);
    await refresh();
    navigate('/pair', { replace: true });
  });

  // The Home Screen app opens without the link's ?code=, so the install screen asks people to copy it.
  async function pasteCode() {
    try {
      const raw = await navigator.clipboard.readText();
      const found = raw.toUpperCase().match(/\b[A-HJ-NP-Z2-9]{6}\b/);
      if (found) setCode(found[0]); else setError('No code on the clipboard. Type it in instead.');
    } catch { setError('Couldn’t read the clipboard. Type the code in instead.'); }
  }

  const join = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await ensureSignedIn();
      const { data, error } = await supabase.rpc('join_space', {
        p_pairing_code: code.trim().toUpperCase(), p_display_name: name.trim(),
      });
      if (error) throw new Error(error.message);
      one(data as JoinSpaceResult | JoinSpaceResult[]);
      await refresh();
      navigate('/pair', { replace: true });
    });
  };

  return (
    <div className="page page-narrow onboarding">
      <div className="brand-mark" aria-hidden>V</div>
      <h1 className="title">Verdict</h1>
      <p className="muted center">Save it. Get a yes or no. Decide.</p>

      <div className="stack" data-kb-group>
      <label className="field">
        <span>Your name</span>
        <input
          value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Tanash"
          autoComplete="given-name" maxLength={40}
        />
      </label>

      {mode === 'choose' && (
        <div className="stack">
          <button className="btn btn-primary btn-lg" disabled={!nameOk} onClick={() => setMode('create')}>
            Start a new space
          </button>
          <button className="btn btn-lg" disabled={!nameOk} onClick={() => setMode('join')}>
            I have a code
          </button>
        </div>
      )}
      </div>

      {mode === 'create' && (
        <div className="stack">
          <p className="label">What will you mostly do?</p>
          <button className="btn btn-lg choice" disabled={busy} onClick={() => create('adder')}>
            <strong>Add things</strong><span className="muted">Share screenshots, decide what to buy</span>
          </button>
          <button className="btn btn-lg choice" disabled={busy} onClick={() => create('reviewer')}>
            <strong>Review things</strong><span className="muted">Say yes or no</span>
          </button>
          <button className="btn-link" onClick={() => setMode('choose')}>Back</button>
        </div>
      )}

      {mode === 'join' && (
        <form className="stack" onSubmit={join} data-kb-group>
          <label className="field">
            <span>Pairing code</span>
            <input
              className="code-input" value={code} maxLength={6} placeholder="ABC234"
              onChange={e => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              autoCapitalize="characters" autoCorrect="off" spellCheck={false} inputMode="text"
            />
          </label>
          {code.length !== 6 && (
            <button type="button" className="btn" onClick={pasteCode}>Paste code</button>
          )}
          <button className="btn btn-primary btn-lg" disabled={busy || code.length !== 6 || !nameOk}>
            {busy ? 'Joining…' : 'Join'}
          </button>
          <button type="button" className="btn-link" onClick={() => setMode('choose')}>Back</button>
        </form>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  );
}
