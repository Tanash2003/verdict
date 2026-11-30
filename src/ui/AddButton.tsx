import { CaptureButton, summarise } from '../capture/index.ts';
import { toast } from './toast.tsx';

const ERRORS: Record<string, string> = {
  network: 'No connection. Try again.',
  too_many_images: 'Too many at once. Pick up to 20.',
  image_too_large: 'One of those images is too large.',
  unsupported_type: 'That file type isn’t supported.',
  unauthorized: 'Signed out. Reopen the app.',
};

/** In-app picker (src/capture). Shows only a short "N added" toast, then calls onAdded. */
export function AddButton({ onAdded, label = '+ Add' }: { onAdded?: () => void; label?: string }) {
  return (
    <CaptureButton
      className="btn btn-primary btn-sm"
      onDone={r => { toast(summarise(r)); onAdded?.(); }}
      onError={e => toast(ERRORS[e.code] ?? 'Couldn’t add those. Try again.')}
    >
      {label}
    </CaptureButton>
  );
}
