import { useState } from 'react';
import { supabase } from '../../shared/supabase.ts';
import type { RotateUploadTokenResult } from '../../shared/types.ts';
import { toast } from '../../ui/toast.tsx';
import { usePairingCode } from '../onboarding/Pair.tsx';
import { NotifyControl } from '../push/NotifyControl.tsx';
import { useSession } from '../session/session.tsx';

// Optional: iCloud link to the shared Shortcut (not a secret). See SHORTCUT_SETUP.md.
const SHORTCUT_URL = import.meta.env.VITE_SHORTCUT_URL as string | undefined;

export function Settings() {
  const { member, partner, userId, refresh } = useSession();
  const code = usePairingCode(member.space_id);
  const [name, setName] = useState(member.display_name);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function saveName() {
    const clean = name.trim();
    if (!clean || clean === member.display_name) return;
    const { error } = await supabase.from('members').update({ display_name: clean }).eq('user_id', userId);
    if (error) toast(error.message);
    else { toast('Saved'); void refresh(); }
  }

  async function rotate() {
    if (token === null && !confirm('Make a new upload token? Any Shortcut using the old one stops working.')) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('rotate_upload_token');
    setBusy(false);
    if (error) { toast(error.message); return; }
    const r = (Array.isArray(data) ? data[0] : data) as RotateUploadTokenResult;
    setToken(r.token);
  }

  async function copy() {
    if (!token) return;
    try { await navigator.clipboard.writeText(token); toast('Token copied'); }
    catch { toast('Copy failed. Press and hold the token to copy it.'); }
  }

  return (
    <div className="page">
      <header className="page-head"><h1 className="title">Settings</h1></header>

      <section className="card-section">
        <label className="field">
          <span>Your name</span>
          <input value={name} onChange={e => setName(e.target.value)} onBlur={saveName} maxLength={40} />
        </label>
        <p className="muted small">
          {member.role === 'reviewer' ? 'You review' : 'You add'}
          {partner ? ` · paired with ${partner.display_name}` : code ? ` · pairing code ${code}` : ''}
        </p>
      </section>

      <section className="card-section">
        <h2 className="section-title">Share-sheet Shortcut</h2>
        <p className="muted small">
          The Shortcut needs your upload token. It’s shown once; making a new one turns off the old one.
        </p>
        {token && (
          <div className="token-box">
            <code className="token" onClick={copy}>{token}</code>
            <button className="btn btn-sm" onClick={copy}>Copy</button>
          </div>
        )}
        <button className="btn btn-lg" disabled={busy} onClick={rotate}>
          {token ? 'Make another' : 'New upload token'}
        </button>
        {SHORTCUT_URL && (
          <a className="btn btn-primary btn-lg" href={SHORTCUT_URL} target="_blank" rel="noopener noreferrer">
            Get the Shortcut
          </a>
        )}
      </section>

      <section className="card-section">
        <NotifyControl userId={userId} variant="toggle" />
      </section>
    </div>
  );
}
