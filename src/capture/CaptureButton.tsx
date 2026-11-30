// Drop-in "Add" button: tap → photo picker (multi-select) → compress → ingest.
// Unstyled on purpose; pass className and children. Shows "Adding 2/5…" while working.
import type { ReactNode } from 'react';
import type { IngestResponse } from '../shared/types.ts';
import type { IngestError } from './upload.ts';
import { useCapture } from './useCapture.ts';

export interface CaptureButtonProps {
  className?: string;
  /** Button content when idle. Default "Add screenshots". */
  children?: ReactNode;
  onDone?: (result: IngestResponse) => void;
  onError?: (error: IngestError) => void;
}

export function CaptureButton({ className, children = 'Add screenshots', onDone, onError }: CaptureButtonProps) {
  const { state, pick, inputProps, busy } = useCapture({ onDone, onError });
  return (
    <>
      <input {...inputProps} />
      <button type="button" className={className} onClick={pick} disabled={busy} aria-busy={busy}>
        {state.status === 'working' ? `Adding ${state.done}/${state.total}…` : children}
      </button>
    </>
  );
}
