// Entry: the sign-up / log-in screen first, then the charts (loaded only once signed in).
import type { Session } from '@supabase/supabase-js';
import { currentSession, LEDGR, message, sb } from './auth';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
let mode: 'signup' | 'login' = 'signup';
let started = false;
let stopWaiting: (() => void) | null = null;

function enter(session: Session) {
    stopWaiting?.();
    $('auth').hidden = true;
    $('app').hidden = false;
    $('who').textContent = session.user.email ?? '';
    if (!started) { started = true; void import('./app').then((m) => m.startApp()); }
}

function leave() {
    // Simplest clean state: reload into the sign-in screen.
    location.reload();
}

function setMode(m: typeof mode) {
    mode = m;
    $('auth-title').textContent = m === 'signup' ? 'Create your account' : 'Welcome back';
    $('auth-sub').innerHTML = m === 'signup' ? 'Free. Use the same account as your LEDGR journal.' : 'Log in with your LEDGR account.';
    $('f-name').hidden = m !== 'signup';
    $('f-agree').hidden = m !== 'signup';
    $('forgot').hidden = m !== 'login';
    $('submit').textContent = m === 'signup' ? 'Create account' : 'Log in';
    $('switch').innerHTML = m === 'signup' ? 'Already have an account? <button type="button" id="to-login">Log in</button>' : 'New here? <button type="button" id="to-signup">Create an account</button>';
    $('to-login')?.addEventListener('click', () => setMode('login'));
    $('to-signup')?.addEventListener('click', () => setMode('signup'));
    const pw = $<HTMLInputElement>('password');
    pw.autocomplete = m === 'signup' ? 'new-password' : 'current-password';
    pw.placeholder = m === 'signup' ? 'At least 8 characters' : '';
    error(null);
}

function error(text: string | null) { const e = $('auth-error'); e.hidden = !text; e.textContent = text ?? ''; }
function busy(on: boolean) { const b = $<HTMLButtonElement>('submit'); b.disabled = on; b.classList.toggle('busy', on); }

/** After sign-up: keep trying to log in, so confirming the email on any device (e.g. a phone) logs this tab in. */
function waitForConfirm(email: string, password: string) {
    $('auth-form').hidden = true;
    $('inbox').hidden = false;
    $('inbox-email').textContent = email;
    const tryLogin = async () => {
        const { data, error: err } = await sb!.auth.signInWithPassword({ email, password });
        if (data.session) enter(data.session);
        return err;
    };
    let stop = false;
    const started = Date.now();
    const tick = () => { if (!stop && Date.now() - started < 30 * 60e3) void tryLogin(); };
    const timer = setInterval(tick, 10_000);
    const onBack = () => { if (document.visibilityState === 'visible') tick(); };
    addEventListener('focus', onBack); document.addEventListener('visibilitychange', onBack);
    stopWaiting = () => { stop = true; clearInterval(timer); removeEventListener('focus', onBack); document.removeEventListener('visibilitychange', onBack); };
    $('confirmed').onclick = async () => {
        const b = $<HTMLButtonElement>('confirmed'); b.disabled = true;
        const err = await tryLogin();
        b.disabled = false;
        const e = $('inbox-error');
        e.hidden = !err;
        e.textContent = err ? ((err.message ?? '').toLowerCase().includes('not confirmed') ? 'Not confirmed yet. Tap the button in the email first.' : message(err)) : '';
    };
    $('back').onclick = () => { stopWaiting?.(); $('inbox').hidden = true; $('auth-form').hidden = false; setMode('login'); };
}

async function submit(e: Event) {
    e.preventDefault();
    error(null);
    if (!sb) return error('Accounts aren’t connected yet. Add the Supabase settings in Vercel (see the README).');
    const email = $<HTMLInputElement>('email').value.trim(), password = $<HTMLInputElement>('password').value;
    if (!email) return error('Enter your email.');
    if (password.length < 8) return error('Use a password of at least 8 characters.');
    if (mode === 'signup' && !$<HTMLInputElement>('agree').checked) return error('Please accept the terms and privacy policy.');
    busy(true);
    if (mode === 'signup') {
        const name = $<HTMLInputElement>('name').value.trim().slice(0, 40);
        const { data, error: err } = await sb.auth.signUp({ email, password, options: { data: { display_name: name }, emailRedirectTo: `${LEDGR}/auth/callback` } });
        busy(false);
        if (err) return error(message(err));
        if (data.session) return enter(data.session);
        waitForConfirm(email, password);
    } else {
        const { data, error: err } = await sb.auth.signInWithPassword({ email, password });
        busy(false);
        if (err) return error(message(err));
        if (data.session) enter(data.session);
    }
}

async function google() {
    if (!sb) return error('Accounts aren’t connected yet.');
    const { error: err } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname } });
    if (err) error(message(err));
}

$('auth-form').addEventListener('submit', submit);
$('google').onclick = () => void google();
$('signout').onclick = async () => { await sb?.auth.signOut(); leave(); };
setMode('signup');

sb?.auth.onAuthStateChange((_e, s) => { if (s && !started) enter(s); });
void currentSession().then((s) => {
    $('boot').hidden = true;
    if (s) enter(s);
    else $('auth').hidden = false;
    if (!sb) error('Accounts aren’t connected yet. Add the Supabase settings in Vercel (see the README).');
});

// Decorative candles behind the pitch (not market data).
function drawArt() {
    const c = $<HTMLCanvasElement>('art'), dpr = devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return;
    c.width = w * dpr; c.height = h * dpr;
    const x = c.getContext('2d')!;
    x.scale(dpr, dpr);
    let seed = 11; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = Math.floor(w / 11), bars: { o: number; c: number; h: number; l: number }[] = [];
    let p = 100;
    for (let i = 0; i < n; i++) { const o = p, cl = o + (r() - 0.46) * 3.2; bars.push({ o, c: cl, h: Math.max(o, cl) + r() * 1.6, l: Math.min(o, cl) - r() * 1.6 }); p = cl; }
    const lo = Math.min(...bars.map((b) => b.l)), hi = Math.max(...bars.map((b) => b.h)), Y = (v: number) => h - 20 - ((v - lo) / (hi - lo)) * (h - 40);
    x.strokeStyle = 'rgba(255,255,255,.04)';
    for (let gy = 0; gy < h; gy += 48) { x.beginPath(); x.moveTo(0, gy); x.lineTo(w, gy); x.stroke(); }
    bars.forEach((b, i) => {
        const up = b.c >= b.o, X = i * 11 + 5;
        x.globalAlpha = 0.25 + 0.75 * (i / n);
        x.strokeStyle = x.fillStyle = up ? '#089981' : '#f23645';
        x.beginPath(); x.moveTo(X, Y(b.h)); x.lineTo(X, Y(b.l)); x.stroke();
        x.fillRect(X - 3, Y(Math.max(b.o, b.c)), 6, Math.max(1.5, Math.abs(Y(b.o) - Y(b.c))));
    });
    x.globalAlpha = 1;
}
const artObserver = new ResizeObserver(() => drawArt());
artObserver.observe($('art'));
