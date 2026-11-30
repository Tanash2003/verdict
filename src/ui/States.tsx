import type { ReactNode } from 'react';

export function Centered({ children }: { children: ReactNode }) {
  return <div className="centered">{children}</div>;
}

export function Spinner() {
  return <Centered><div className="spinner" aria-label="Loading" /></Centered>;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Centered>
      <p className="muted">{message}</p>
      {onRetry && <button className="btn" onClick={onRetry}>Try again</button>}
    </Centered>
  );
}
