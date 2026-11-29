"use client";
/**
 * "Install LEDGR on your phone": LEDGR installs from the browser as a home-screen app (no App Store).
 * iPhone/iPad: Safari → Share → Add to Home Screen. Android: the browser's install prompt.
 */
import { Check, MoreVertical, PlusSquare, Share, Smartphone, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, Card, Modal, SectionTitle } from "./ui";

type Platform = "ios" | "android" | "desktop";
interface PromptEvent extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }

// The install prompt Chrome/Android offers, kept so a button can show it later.
let deferred: PromptEvent | null = null;
const subs = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as PromptEvent; subs.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { deferred = null; subs.forEach((f) => f()); });
}

export function useInstall() {
  const canPrompt = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => !!deferred, () => false);
  const [info, setInfo] = useState<{ platform: Platform; standalone: boolean; safari: boolean } | null>(null);
  useEffect(() => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); // iPadOS reports as a Mac
    const android = /Android/.test(ua);
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const safari = ios && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    setInfo({ platform: ios ? "ios" : android ? "android" : "desktop", standalone, safari });
  }, []);
  return { ...info, canPrompt, prompt: async () => { if (!deferred) return; await deferred.prompt(); deferred = null; subs.forEach((f) => f()); } };
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-card-2 text-[13px] font-semibold text-text">{n}</span>
      <span className="pt-1 text-[14px] leading-relaxed text-text-2">{children}</span>
    </li>
  );
}

const Key = ({ children }: { children: React.ReactNode }) => <b className="inline-flex items-center gap-1 rounded-md bg-card-2 px-1.5 py-0.5 font-medium text-text">{children}</b>;

/** The steps for this device. */
export function InstallSteps({ platform, safari, canPrompt, onInstall }: { platform: Platform; safari?: boolean; canPrompt: boolean; onInstall: () => void }) {
  if (platform === "ios") {
    return (
      <ol className="space-y-3">
        {!safari && <li className="rounded-xl bg-card-2/60 px-3 py-2 text-[13px] text-text-2">First open <b className="text-text">ledgrjournal.app</b> in <b className="text-text">Safari</b> (the blue compass app), then:</li>}
        <Step n={1}>Tap the <Key><Share size={13} /> Share</Key> button at the bottom of Safari (top right on iPad).</Step>
        <Step n={2}>Scroll down and tap <Key><PlusSquare size={13} /> Add to Home Screen</Key>.</Step>
        <Step n={3}>Tap <Key>Add</Key>. LEDGR is now on your home screen and opens full screen, like an app.</Step>
      </ol>
    );
  }
  if (platform === "android") {
    return canPrompt ? (
      <Button variant="accent" icon={<Smartphone size={15} />} onClick={onInstall}>Install LEDGR</Button>
    ) : (
      <ol className="space-y-3">
        <Step n={1}>Open <b className="text-text">ledgrjournal.app</b> in Chrome.</Step>
        <Step n={2}>Tap the <Key><MoreVertical size={13} /> menu</Key> at the top right.</Step>
        <Step n={3}>Tap <Key>Install app</Key> or <Key>Add to Home screen</Key>.</Step>
      </ol>
    );
  }
  return (
    <ol className="space-y-3">
      <Step n={1}>On your iPhone, open <b className="text-text">ledgrjournal.app</b> in Safari and sign in.</Step>
      <Step n={2}>Tap <Key><Share size={13} /> Share</Key>, then <Key><PlusSquare size={13} /> Add to Home Screen</Key>, then <Key>Add</Key>.</Step>
      <Step n={3}>On Android: Chrome → <Key><MoreVertical size={13} /> menu</Key> → <Key>Install app</Key>.</Step>
    </ol>
  );
}

/** Settings card: install LEDGR on this phone, or how to on a phone. */
export function InstallCard() {
  const s = useInstall();
  if (!s.platform) return null;
  return (
    <Card>
      <SectionTitle title="LEDGR on your phone" />
      {s.standalone ? (
        <p className="flex items-center gap-2 text-[14px] text-text-2"><Check size={16} className="text-pos" /> Installed. You're using the LEDGR app.</p>
      ) : (
        <>
          <p className="mb-4 text-[14px] text-text-2">Add LEDGR to your home screen. It opens full screen like an app, with your journal saved on the phone. No App Store needed.</p>
          <InstallSteps platform={s.platform} safari={s.safari} canPrompt={s.canPrompt} onInstall={() => void s.prompt()} />
        </>
      )}
    </Card>
  );
}

const DISMISS = "ledgr.installBanner";

/** A small one-time banner on phones that aren't using the installed app yet. */
export function InstallBanner() {
  const s = useInstall();
  const [hidden, setHidden] = useState(true);
  const [open, setOpen] = useState(false);
  useEffect(() => { try { setHidden(localStorage.getItem(DISMISS) === "1"); } catch { setHidden(false); } }, []);
  if (!s.platform || s.platform === "desktop" || s.standalone || hidden) return null;
  const dismiss = () => { setHidden(true); try { localStorage.setItem(DISMISS, "1"); } catch { /* ignore */ } };
  return (
    <>
      <div className="mb-4 flex items-center gap-3 rounded-2xl border border-line bg-card px-4 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-card-2 text-text"><Smartphone size={17} /></span>
        <p className="min-w-0 flex-1 text-[13.5px] text-text-2"><b className="text-text">Get the LEDGR app.</b> Add it to your home screen in 3 taps.</p>
        <Button size="sm" variant="accent" onClick={() => (s.platform === "android" && s.canPrompt ? void s.prompt() : setOpen(true))}>{s.platform === "android" && s.canPrompt ? "Install" : "How"}</Button>
        <button type="button" aria-label="Hide" onClick={dismiss} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:text-text"><X size={15} /></button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Install LEDGR" description="Free · opens full screen · your journal stays on your phone" size="sm"
        footer={<Button onClick={() => { setOpen(false); dismiss(); }}>Done</Button>}>
        <InstallSteps platform={s.platform} safari={s.safari} canPrompt={s.canPrompt} onInstall={() => void s.prompt()} />
      </Modal>
    </>
  );
}
