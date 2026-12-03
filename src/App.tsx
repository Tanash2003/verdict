import { useEffect, type ReactNode } from 'react';
import { Feed } from './features/feed/Feed.tsx';
import { ItemPage } from './features/item/ItemPage.tsx';
import { Archive } from './features/list/Archive.tsx';
import { ListView } from './features/list/ListView.tsx';
import { Onboarding } from './features/onboarding/Onboarding.tsx';
import { Pair } from './features/onboarding/Pair.tsx';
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

  // Re-save this device's push subscription on start (foreground is handled in PushBanner.tsx).
  useEffect(() => { if (signedInMember) void checkPush(); }, [signedInMember]);

  if (state.status === 'loading') return <Spinner />;
  if (state.status === 'error') return <ErrorState message={state.message} onRetry={refresh} />;

  // No space yet: onboarding is the only screen.
  if (!state.member) return pathname === '/onboarding' ? <Onboarding /> : <Redirect to="/onboarding" />;

  const role = state.member.role;
  const item = pathname.match(/^\/item\/([0-9a-f-]+)$/i);

  let screen: ReactNode;
  let tabs = true;
  switch (pathname) {
    case '/': return <Redirect to={role === 'reviewer' ? '/feed' : '/list'} />;
    case '/onboarding': return <Redirect to="/" />;
    case '/pair': return <Pair />;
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
      {tabs && <TabBar pathname={pathname} fromList={search.has('start')} />}
    </div>
  );
}

const TABS = [
  { to: '/feed', label: 'Review', icon: 'M5 4h14v16H5z M9 9l3 3 3-3' },
  { to: '/list', label: 'List', icon: 'M5 6h14 M5 12h14 M5 18h14' },
  { to: '/shortlists', label: 'Shortlists', icon: 'M7 4h10v16l-5-4-5 4z' },
  { to: '/settings', label: 'Settings', icon: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M4 12h2 M18 12h2 M12 4v2 M12 18v2' },
];

function TabBar({ pathname, fromList }: { pathname: string; fromList: boolean }) {
  return (
    <nav className={`tabbar ${pathname === '/feed' ? 'dark' : ''}`}>
      {TABS.map(t => {
        const listish = pathname === '/archive' || (pathname === '/feed' && fromList);
        const on = t.to === '/list' ? pathname === '/list' || listish : pathname === t.to && !listish;
        return (
          <Link key={t.to} to={t.to} replace className={`tab ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined}>
            <svg viewBox="0 0 24 24" aria-hidden><path d={t.icon} /></svg>
            <span>{t.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
