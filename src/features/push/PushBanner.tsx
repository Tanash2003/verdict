import { useEffect, useState } from 'react';
import { toast } from '../../ui/toast.tsx';
import { enablePush, healPush } from './push.ts';

// One check per app start or foreground, shared by every banner on screen.
let pending: Promise<boolean> | null = null;
const listeners = new Set<(v: boolean) => void>();
/** Heal the push subscription (start + every foreground). Safe to call often. */
export function checkPush() {
  pending ??= healPush().catch(() => false).then(v => { listeners.forEach(l => l(v)); return v; });
  return pending;
}
/** Call after a successful enablePush so every banner hides. */
export function markPushOn() {
  pending = Promise.resolve(false);
  listeners.forEach(l => l(false));
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { pending = null; void checkPush(); }
  });
}

/** "Notifications are off · Turn on" when permission is granted but this device lost its subscription. */
export function PushBanner() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listeners.add(setShow);
    void checkPush().then(setShow);
    return () => { listeners.delete(setShow); };
  }, []);

  if (!show) return null;

  async function turnOn() {
    setBusy(true);
    try {
      const s = await enablePush();
      if (s === 'on') { markPushOn(); toast('Notifications are on'); }
      else toast('Notifications are blocked in iOS Settings');
    } catch (e) { toast((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="banner" role="status">
      <span>Notifications are off</span>
      <button className="btn btn-sm" disabled={busy} onClick={turnOn}>Turn on</button>
    </div>
  );
}
