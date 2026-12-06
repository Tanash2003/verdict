import { useEffect, useReducer, useState, type ReactNode } from 'react';
import { supabase } from './shared/supabase.ts';
import { Feed } from './features/feed/Feed.tsx';
import { ItemPage } from './features/item/ItemPage.tsx';
import { Archive } from './features/list/Archive.tsx';
import { ListView } from './features/list/ListView.tsx';
import { Onboarding } from './features/onboarding/Onboarding.tsx';
import { Install, browserAllowed } from './features/onboarding/Install.tsx';
import { Pair } from './features/onboarding/Pair.tsx';
import { Welcome } from './features/onboarding/Welcome.tsx';
import { isStandalone } from './features/push/push.ts';
import { checkPush } from './features/push/PushBanner.tsx';
import { SessionProvider, useSessionState } from './features/session/session.tsx';
import { Settings } from './features/settings/Settings.tsx';
import { Shortlists } from './features/shortlists/Shortlists.tsx';
import { Link, navigate, useLocation } from './ui/router.tsx';
import { ErrorState, Spinner } from './ui/States.tsx';
import { Toaster } from './ui/toast.tsx';

export default function App() {
  return (
    <SessionProvider>
      <Shell />
      <Toaster />
    </SessionProvider>
  );
}

function Redirect({ to }: { to: string }) {
  useEffect(() => { navigate(to, { replace: true }); }, [to]);
  return <Spinner />;
}

function Shell() {
  const { state, refresh } = useSessionState();
  const { pathname, search } = useLocation();
  const signedInMember = state.status === 'ready' && !!state.member;
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  // Re-save this device's push subscription on start (foreground is handled in PushBanner.tsx).
  useEffect(() => { if (signedInMember) void checkPush(); }, [signedInMember]);

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={refresh} />;

  // No space yet. In a browser tab, install first (CONTRACTS v1.6); in the installed app, onboarding is the only screen.
  if (!state.member) {
    if (!isStandalone() && !browserAllowed()) return <Install onContinue={rerender} />;
    const code = search.get('code');
    return pathname === '/onboarding' ? <Onboarding /> : <Redirect to={`/onboarding${code ? `?code=${encodeURIComponent(code)}` : ''}`} />;
  }

  const role = state.member.role;
  const item = pathname.match(/^\/item\/([0-9a-f-]+)$/i);

  let screen: ReactNode;
  let tabs = true;
  switch (pathname) {
    case '/': return <Redirect to={role === 'reviewer' ? '/feed' : '/list'} />;
    case '/onboarding': return <Redirect to="/" />;
    case '/pair': return <Pair />;
    case '/welcome': return <Welcome />;
    case '/feed': screen = <Feed />; break;
    case '/list': screen = <ListView />; break;
    case '/archive': screen = <Archive />; break;
    case '/shortlists': screen = <Shortlists />; break;
    case '/settings': screen = <Settings />; break;
    default:
      if (!item) return <Redirect to="/" />;
      screen = <ItemPage id={item[1]} />;
      tabs = false;
  }

  return (
    <div className="app">
      <main className="app-main">{screen}</main>
      {tabs && <TabBar pathname={pathname} fromList={search.has('start')} reviewer={role === 'reviewer'} />}
    </div>
  );
}

const TABS = [
  { to: '/feed', label: 'Review', icon: 'M5 4h14v16H5z M9 9l3 3 3-3' },
  { to: '/list', label: 'List', icon: 'M5 6h14 M5 12h14 M5 18h14' },
  { to: '/shortlists', label: 'Shortlists', icon: 'M7 4h10v16l-5-4-5 4z' },
  { to: '/settings', label: 'Settings', icon: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M4 12h2 M18 12h2 M12 4v2 M12 18v2' },
];

/** Items waiting for this reviewer (item_counts.unreviewed), for the Review tab badge. */
function useWaiting(enabled: boolean, pathname: string) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const load = () => {
      void supabase.rpc('item_counts').then(({ data }) => {
        const row = (Array.isArray(data) ? data[0] : data) as { unreviewed?: number } | null;
        setN(row?.unreviewed ?? 0);
      });
    };
    load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [enabled, pathname]);
  return enabled ? n : 0;
}

function TabBar({ pathname, fromList, reviewer }: { pathname: string; fromList: boolean; reviewer: boolean }) {
  const waiting = useWaiting(reviewer, pathname);
  return (
    <nav className={`tabbar ${pathname === '/feed' ? 'dark' : ''}`}>
      {TABS.map(t => {
        const listish = pathname === '/archive' || (pathname === '/feed' && fromList);
        const on = t.to === '/list' ? pathname === '/list' || listish : pathname === t.to && !listish;
        return (
          <Link key={t.to} to={t.to} replace className={`tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
            <span className="tab-icon">
              <svg viewBox="0 0 24 24" aria-hidden><path d={t.icon} /></svg>
              {t.to === '/feed' && waiting > 0 && <span className="tab-badge" aria-label={`${waiting} to review`}>{waiting > 99 ? '99+' : waiting}</span>}
            </span>
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
