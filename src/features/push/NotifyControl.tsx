import { useEffect, useState } from 'react';
import { toast } from '../../ui/toast.tsx';
import { disablePush, enablePush, getPushState, type PushState } from './push.ts';
import { markPushOn } from './PushBanner.tsx';

/** Notification permission button (onboarding) or toggle (settings). */
export function NotifyControl({ variant }: { variant: 'button' | 'toggle' }) {
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { getPushState().then(setState, () => setState('unsupported')); }, []);

  async function flip(on: boolean) {
    setBusy(true);
    setError(null);
    try {
      const next = on ? await enablePush() : await disablePush();
      setState(next);
      if (next === 'on') markPushOn();
    }
    catch (e) { setError((e as Error).message); toast((e as Error).message); }
    finally { setBusy(false); }
  }

  if (state === null) return null;
  const hint: Partial<Record<PushState, string>> = {
    'needs-install': 'Add Verdict to your Home Screen first, then open it from there.',
    unsupported: 'This browser can’t do notifications. On iPhone you need iOS 16.4 or later.',
    denied: 'Notifications are blocked. Turn them on in Settings › Notifications › Verdict.',
  };

  if (variant === 'button') {
    if (state === 'on') return <p className="ok">Notifications are on.</p>;
    if (hint[state]) return <p className="muted small">{hint[state]}</p>;
    return (
      <>
        <button className="btn btn-primary btn-lg" disabled={busy} onClick={() => flip(true)}>
          {busy ? 'Turning on…' : 'Turn on notifications'}
        </button>
        {error && <p className="error small">{error}</p>}
      </>
    );
  }

  return (
    <div>
      <label className="row-toggle">
        <span>Notifications</span>
        <input
          type="checkbox" role="switch" className="switch"
          checked={state === 'on'} disabled={busy || !!hint[state]}
          onChange={e => flip(e.target.checked)}
        />
      </label>
      {hint[state] && <p className="muted small">{hint[state]}</p>}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
