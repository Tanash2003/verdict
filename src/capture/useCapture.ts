// React hook around the upload queue: owns a hidden multi-select <input type=file> and the upload state.
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { IngestError, getUploadQueue, toOutcome, uploadScreenshots, type UploadOptions, type UploadResult } from './upload.ts';
import { useUploadQueue } from './useUploadQueue.ts';

export type CaptureState =
  | { status: 'idle' }
  | { status: 'working'; phase: 'compressing' | 'uploading'; done: number; total: number; label: string }
  | { status: 'done'; result: UploadResult }
  | { status: 'error'; error: IngestError };

export interface UseCaptureOptions {
  /** A batch finished (summed over every image, including ones saved after a resume or relaunch). */
  onDone?: (result: UploadResult) => void;
  /** Nothing in a batch could be saved, or the user is signed out (code 'unauthorized'). */
  onError?: (error: IngestError) => void;
}

export function useCapture(options: UseCaptureOptions = {}) {
  const [last, setLast] = useState<CaptureState>({ status: 'idle' });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optsRef = useRef(options);
  useEffect(() => { optsRef.current = options; });
  const queue = useUploadQueue();

  const report = useCallback((r: UploadResult) => {
    try {
      const result = toOutcome(r);
      setLast({ status: 'done', result });
      optsRef.current.onDone?.(result);
    } catch (e) {
      const error = e as IngestError;
      setLast({ status: 'error', error });
      optsRef.current.onError?.(error);
    }
  }, []);

  // Batches finished after a relaunch have no caller waiting; the first mounted hook announces them.
  useEffect(() => getUploadQueue().subscribe(e => {
    if (e.type === 'done' && getUploadQueue().claim(e.result.batchId)) report(e.result);
    if (e.type === 'blocked') {
      const error = new IngestError('unauthorized', 401, 'Signed out');
      setLast({ status: 'error', error });
      optsRef.current.onError?.(error);
    }
  }), [report]);

  const upload = useCallback(async (files: File[], opts: Omit<UploadOptions, 'onProgress'> = {}) => {
    if (files.length === 0) return null;
    try {
      const result = await uploadScreenshots(files, opts);
      report(result);
      return result;
    } catch (e) {
      const error = e instanceof IngestError ? e : new IngestError('internal', 0, String(e));
      setLast({ status: 'error', error });
      optsRef.current.onError?.(error);
      return null;
    }
  }, [report]);

  /** Opens the iOS photo picker. Must be called from a user gesture (tap handler). */
  const pick = useCallback(() => inputRef.current?.click(), []);
  const reset = useCallback(() => setLast({ status: 'idle' }), []);

  /** Spread onto a hidden <input>: `<input {...inputProps} />`. */
  const inputProps = {
    ref: inputRef,
    type: 'file' as const,
    accept: 'image/*',
    multiple: true,
    hidden: true,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = ''; // allow picking the same photos again
      void upload(files);
    },
  };

  // Working state comes from the queue itself, so it also shows work resumed from an earlier session.
  const state: CaptureState = queue.current && queue.pending > 0 && !queue.blocked
    ? { status: 'working', phase: 'uploading', done: queue.current.done, total: queue.current.total, label: queue.label ?? '' }
    : last;

  return { state, pick, upload, reset, inputProps, busy: state.status === 'working', pending: queue.pending };
}
