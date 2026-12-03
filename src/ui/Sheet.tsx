import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Bottom sheet. Tap the backdrop to close. Rendered into <body> so it sits above the tab bar:
 * on iOS the scrolling main area traps z-index, which let the tab bar cover sheets.
 */
export function Sheet({ open, onClose, title, children }: {
  open: boolean; onClose: () => void; title?: string; children: ReactNode;
}) {
  if (!open) return null;
  return createPortal(
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
        <div className="sheet-grip" />
        {title && <h2 className="sheet-title">{title}</h2>}
        {children}
      </div>
    </div>,
    document.body,
  );
}
