import { CaptureButton, summarise, type UploadResult } from '../capture/index.ts';
import { toast } from './toast.tsx';

const ERRORS: Record<string, string> = {
  network: 'No connection. Try again.',
  too_many_images: 'Too many at once. Pick up to 20.',
  image_too_large: 'too large',
  unsupported_type: 'file type not supported',
  unauthorized: 'Signed out. Reopen the app.',
};

function doneText(r: UploadResult): string {
  const text = summarise(r);
  const why = r.failed[0] && (ERRORS[r.failed[0].code] ?? r.failed[0].message);
  return why && r.failed.length ? `${text} (${why})` : text;
}

/** In-app picker (src/capture). Shows only a short "N added" toast, then calls onAdded. */
export function AddButton({ onAdded, label = '+ Add', className = 'btn btn-primary btn-sm' }: {
  onAdded?: () => void; label?: string; className?: string;
}) {
  return (
    <CaptureButton
      className={className}
      onDone={r => { toast(doneText(r)); onAdded?.(); }}
      onError={e => toast(e.code === 'unauthorized' || e.code === 'network' || e.code === 'too_many_images'
        ? ERRORS[e.code] : 'Couldn’t add those. Try again.')}
    >
      {label}
    </CaptureButton>
  );
}
