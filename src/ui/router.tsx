// Tiny history-API router. No dependency needed for nine routes.
import { useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
if (typeof window !== 'undefined') window.addEventListener('popstate', emit);

// How many entries this app has pushed in this run. A notification or fresh launch starts at 0,
// so Back there goes to the fallback ("/" = the person's home tab) instead of leaving the app.
let depth = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => { depth = Math.max(0, depth - 1); });
}

export function navigate(to: string, opts: { replace?: boolean; state?: unknown } = {}) {
  if (to === location.pathname + location.search && opts.state === undefined) return;
  history[opts.replace ? 'replaceState' : 'pushState'](opts.state ?? null, '', to);
  if (!opts.replace) depth++;
  emit();
}

export function goBack(fallback = '/') {
  if (depth > 0) history.back();
  else navigate(fallback, { replace: true });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

export function useLocation() {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.search);
  return useMemo(() => {
    const u = new URL(href, location.origin);
    return { pathname: u.pathname, search: u.searchParams };
  }, [href]);
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; replace?: boolean };

export function Link({ to, replace, onClick, ...rest }: LinkProps) {
  const handle = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to, { replace });
  };
  return <a href={to} onClick={handle} {...rest} />;
}
