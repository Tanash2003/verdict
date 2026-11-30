// React hook around uploadScreenshots: owns a hidden multi-select <input type=file> and the upload state.
import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { IngestResponse } from '../shared/types.ts';
import { IngestError, uploadScreenshots, type UploadOptions } from './upload.ts';

export type CaptureState =
  | { status: 'idle' }
  | { status: 'working'; phase: 'compressing' | 'uploading'; done: number; total: number }
  | { status: 'done'; result: IngestResponse }
  | { status: 'error'; error: IngestError };

export interface UseCaptureOptions {
  onDone?: (result: IngestResponse) => void;
  onError?: (error: IngestError) => void;
}

export function useCapture(options: UseCaptureOptions = {}) {
  const [state, setState] = useState<CaptureState>({ status: 'idle' });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const optsRef = useRef(options);
  useEffect(() => { optsRef.current = options; });

  const upload = useCallback(async (files: File[], opts: Omit<UploadOptions, 'onProgress'> = {}) => {
    if (files.length === 0) return null;
    setState({ status: 'working', phase: 'compressing', done: 0, total: files.length });
    try {
      const result = await uploadScreenshots(files, {
        ...opts,
        onProgress: p => setState({ status: 'working', ...p }),
      });
      setState({ status: 'done', result });
      optsRef.current.onDone?.(result);
      return result;
    } catch (e) {
      const error = e instanceof IngestError ? e : new IngestError('internal', 0, String(e));
      setState({ status: 'error', error });
      optsRef.current.onError?.(error);
      return null;
    }
  }, []);

  /** Opens the iOS photo picker. Must be called from a user gesture (tap handler). */
  const pick = useCallback(() => inputRef.current?.click(), []);
  const reset = useCallback(() => setState({ status: 'idle' }), []);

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

  return { state, pick, upload, reset, inputProps, busy: state.status === 'working' };
}
