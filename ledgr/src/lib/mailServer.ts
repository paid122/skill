/** Server only: sending LEDGR's own emails through its Gmail account, and the unsubscribe links in them. */
import { createHmac, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import { CONTACT_EMAIL } from "@/lib/contact";

const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']+|["']+$/g, "").trim();

/** The Gmail address mail is sent from. LEDGR_MAIL_USER overrides the support address. */
export const mailUser = () => clean(process.env.LEDGR_MAIL_USER) || CONTACT_EMAIL;
/** GMAIL_APP_PASSWORD: a Google App Password for that address. Set on the host only, never in the repo. */
const mailPass = () => clean(process.env.GMAIL_APP_PASSWORD).replace(/\s+/g, "");
export const mailConfigured = () => !!mailPass();

export function mailTransport() {
  return nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: mailUser(), pass: mailPass() }, pool: true, maxConnections: 1 });
}

// Unsubscribe links are signed with the server's secret key, so nobody can opt another person out by guessing an id.
const signKey = () => clean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY);
export function unsubToken(userId: string): string {
  return createHmac("sha256", `ledgr-unsub:${signKey()}`).update(userId).digest("base64url").slice(0, 32);
}
export function unsubValid(userId: string, token: string): boolean {
  if (!signKey() || !userId || !token) return false;
  const a = Buffer.from(unsubToken(userId)), b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
export const unsubUrl = (origin: string, userId: string) => `${origin}/unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubToken(userId)}`;

export type MailVars = { name: string; trades: number; email: string };
/** Fills {name}, {trades} and {email} in a subject or body. Anything else in braces is left as typed. */
export function fill(template: string, v: MailVars): string {
  return template.replace(/\{(name|trades|email)\}/gi, (_, k: string) => String(v[k.toLowerCase() as keyof MailVars]));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FOOT = "You're getting this because you have a LEDGR account.";
export const textBody = (text: string, unsub: string) => `${text.trim()}\n\n--\n${FOOT}\nStop these emails: ${unsub}`;
export function htmlBody(text: string, unsub: string): string {
  const paras = text.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 16px">${esc(p).replace(/\n/g, "<br>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#0a0a0a">$1</a>')}</p>`).join("");
  return `<div style="background:#ffffff;padding:32px 16px;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#0a0a0a;font-size:15.5px;line-height:1.6"><div style="max-width:520px;margin:0 auto"><p style="margin:0 0 28px;font-size:13px;font-weight:700;letter-spacing:0.32em">LEDGR</p>${paras}<p style="margin:36px 0 0;padding-top:16px;border-top:1px solid #e5e5e5;font-size:12px;color:#737373">${FOOT} <a href="${esc(unsub)}" style="color:#737373">Stop these emails</a>.</p></div></div>`;
}
