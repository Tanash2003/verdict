import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../../shared/supabase.ts';
import type { Member } from '../../shared/types.ts';

// upload_token_hash is never selectable by clients, so list columns explicitly.
export const MEMBER_COLS = 'user_id, space_id, display_name, role, created_at';

export type SessionState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; userId: string | null; member: Member | null; members: Member[] };

interface Ctx { state: SessionState; refresh: () => Promise<void> }
export const SessionCtx = createContext<Ctx | null>(null);

async function load(): Promise<SessionState> {
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) return { status: 'error', message: error.message };
  if (!session) return { status: 'ready', userId: null, member: null, members: [] };
  const userId = session.user.id;
  const { data, error: mErr } = await supabase.from('members').select(MEMBER_COLS);
  if (mErr) return { status: 'error', message: mErr.message };
  const members = (data ?? []) as Member[];
  return { status: 'ready', userId, member: members.find(m => m.user_id === userId) ?? null, members };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });
  const refresh = useCallback(async () => {
    try { setState(await load()); }
    catch (e) { setState({ status: 'error', message: (e as Error).message }); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <SessionCtx.Provider value={{ state, refresh }}>{children}</SessionCtx.Provider>;
}

export function useSessionState() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error('SessionProvider missing');
  return c;
}

/** For screens behind the member guard: member is always set. */
export function useSession() {
  const { state, refresh } = useSessionState();
  if (state.status !== 'ready' || !state.member || !state.userId) throw new Error('useSession outside guard');
  const { member, members, userId } = state;
  return {
    userId,
    member,
    members,
    partner: members.find(m => m.user_id !== userId) ?? null,
    reviewer: members.find(m => m.role === 'reviewer') ?? null,
    refresh,
  };
}

export async function ensureSignedIn(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (session) return session.user.id;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) throw new Error(error?.message ?? 'Could not sign in');
  return data.user.id;
}
