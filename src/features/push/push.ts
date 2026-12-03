import { supabase } from '../../shared/supabase.ts';

export type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on';

export function isStandalone(): boolean {
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
    || matchMedia('(display-mode: standalone)').matches;
}

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** The active registration; waits for the SW to activate (up to 5 s) instead of racing it. */
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const timeout = new Promise<null>(r => setTimeout(() => r(null), 5000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function getPushState(): Promise<PushState> {
  // On iOS, PushManager only exists inside the installed Home Screen app (16.4+).
  if (isIOS() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  return (await currentSubscription()) ? 'on' : 'off';
}

/** CONTRACTS v1.3: upsert by endpoint, re-pointed to the caller. */
async function save(sub: PushSubscription) {
  const keys = sub.toJSON().keys ?? {};
  if (!keys.p256dh || !keys.auth) throw new Error('Push subscription has no keys');
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: sub.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
  });
  if (error) throw new Error(`Couldn’t save notification settings: ${error.message}`);
}

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Must be called from a user gesture (iOS). Throws with a readable message on any failure. */
export async function enablePush(): Promise<PushState> {
  if (!supported()) throw new Error('Notifications need Verdict installed on your Home Screen (iOS 16.4+).');
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (!key) throw new Error('Notifications aren’t configured (missing VAPID key).');
  // requestPermission must be the first await so iOS still sees the tap.
  const perm = await Notification.requestPermission();
  if (perm === 'denied') return 'denied';
  if (perm !== 'granted') return 'off';
  const reg = await registration();
  if (!reg) throw new Error('The app’s service worker isn’t ready. Close Verdict and open it again.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) });
    } catch (e) {
      throw new Error(`Couldn’t subscribe: ${(e as Error).message}`);
    }
  }
  await save(sub);
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await currentSubscription();
  if (sub) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  return 'off';
}

/**
 * On start and foreground: re-save an existing subscription (heals rows tied to a stale user or
 * old keys). Returns true when permission is granted but the device has no subscription, i.e.
 * the user needs to tap "Turn on" again.
 */
export async function healPush(): Promise<boolean> {
  if (!supported() || Notification.permission !== 'granted') return false;
  const sub = await currentSubscription();
  if (!sub) return true;
  try { await save(sub); } catch (e) { console.warn(e); }
  return false;
}
