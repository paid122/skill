// Accounts for LEDGR Charts: the same Supabase project as LEDGR, so one account works on both.
// Only the public URL and anon key are used here (Vercel env vars VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY).
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';

const clean = (v: string | undefined) => (v ?? '').trim().replace(/^["']|["']$/g, '').trim();
const URL_ = clean(import.meta.env.VITE_SUPABASE_URL).replace(/\/+$/, '');
const KEY = clean(import.meta.env.VITE_SUPABASE_ANON_KEY);
export const LEDGR = 'https://www.ledgrjournal.app';

export const sb: SupabaseClient | null = URL_ && KEY
    ? createClient(URL_, KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'ledgr-charts-auth' } })
    : null;

export function message(err: { message?: string } | null | undefined): string {
    const m = (err?.message ?? '').toLowerCase();
    if (m.includes('invalid login')) return 'Email or password is incorrect.';
    if (m.includes('email not confirmed')) return 'Confirm your email first. Check your inbox for the link.';
    if (m.includes('already registered') || m.includes('already been registered')) return 'You already have an account. Log in instead.';
    if (m.includes('password') && m.includes('characters')) return 'Use a password of at least 8 characters.';
    if (m.includes('provider is not enabled')) return 'Google sign-in isn’t turned on yet. Use email and password.';
    if (m.includes('rate limit')) return 'Too many attempts. Wait a minute and try again.';
    return err?.message || 'Something went wrong. Try again.';
}

export async function currentSession(): Promise<Session | null> {
    if (!sb) return null;
    const { data } = await sb.auth.getSession();
    return data.session;
}
