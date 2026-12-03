// Drop-in "Add" button: tap → photo picker (multi-select) → compress → ingest.
// Unstyled on purpose; pass className and children. Shows "Saving 3 of 10…" while working (the full
// "· keep Verdict open" label is in useCapture().state.label / useUploadQueue().label).
import type { ReactNode } from 'react';
import type { IngestError, UploadResult } from './upload.ts';
import { useCapture } from './useCapture.ts';

export interface CaptureButtonProps {
  className?: string;
  /** Button content when idle. Default "Add screenshots". */
  children?: ReactNode;
  onDone?: (result: UploadResult) => void;
  onError?: (error: IngestError) => void;
}

export function CaptureButton({ className, children = 'Add screenshots', onDone, onError }: CaptureButtonProps) {
  const { state, pick, inputProps, busy } = useCapture({ onDone, onError });
  return (
    <>
      <input {...inputProps} />
      <button type="button" className={className} onClick={pick} disabled={busy} aria-busy={busy}
        title={state.status === 'working' ? state.label : undefined}>
        {state.status === 'working' ? `Saving ${Math.min(state.done + 1, state.total)} of ${state.total}…` : children}
      </button>
    </>
  );
}
