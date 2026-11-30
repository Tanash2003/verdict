// The one browser Supabase client. Import this everywhere in src/; never create another.
import { createClient } from '@supabase/supabase-js';

// Tolerate the dashboard's ".../rest/v1/" form: supabase-js needs the bare origin.
const url = ((import.meta.env.VITE_SUPABASE_URL as string) ?? '').replace(/\/rest\/v1\/?$/, '').replace(/\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!url || !anonKey) throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY in .env');

export const supabase = createClient(url, anonKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'verdict-auth' },
});

export const FUNCTIONS_URL = `${url}/functions/v1`;
