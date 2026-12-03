// Public API of src/capture (pipeline-owned). Import from 'src/capture/index.ts' only.
export { CaptureButton, type CaptureButtonProps } from './CaptureButton.tsx';
export { useCapture, type CaptureState, type UseCaptureOptions } from './useCapture.ts';
export { useUploadQueue, type UploadQueueView } from './useUploadQueue.ts';
export {
  uploadScreenshots, getUploadQueue, summarise, progressLabel, IngestError, MAX_PER_REQUEST,
  type UploadOptions, type UploadResult,
} from './upload.ts';
export type { FailedItem, QueueSnapshot } from './queue.ts';
export { compressForUpload, TARGET_WIDTH } from './compress.ts';
