// Public API of src/capture (pipeline-owned). Import from 'src/capture/index.ts' only.
export { CaptureButton, type CaptureButtonProps } from './CaptureButton.tsx';
export { useCapture, type CaptureState, type UseCaptureOptions } from './useCapture.ts';
export { uploadScreenshots, summarise, IngestError, MAX_PER_REQUEST, type UploadOptions } from './upload.ts';
export { compressForUpload, TARGET_WIDTH } from './compress.ts';
