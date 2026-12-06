import { toast } from '../../ui/toast.tsx';

/** Share the pairing invite (Pair screen, tutorial, List banner): the share sheet, else copy it. */
export async function shareInvite(code: string | null) {
  if (!code) return;
  const text = `Join me on Verdict. Open this on your iPhone in Safari, add it to your Home Screen, and use code ${code}: ${location.origin}/?code=${code}`;
  try {
    if (navigator.share) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); toast('Invite copied'); }
  } catch { /* cancelled */ }
}
