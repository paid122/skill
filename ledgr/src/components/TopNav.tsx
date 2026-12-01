"use client";
import { Lock } from "lucide-react";
import { PlusTag } from "./PlusGate";
import { usePlan } from "@/lib/usePlus";
import { ChevronDown, Eye, EyeOff, PanelRightOpen, Plus, Search, Upload } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { setUI, useUI } from "@/lib/hooks";
import { openImport, openQuickLog, setPalette } from "@/lib/overlays";
import { useLedgr } from "@/lib/store";
import { cx } from "@/lib/util";
import { LogoMark } from "./Logo";
import { ALL_NAV, isActive, type NavItem, PLAN_PAGES } from "./nav";
import { Button, IconButton } from "./ui";
import { NotificationsButton } from "./AppShell";
import { Avatar } from "./Avatar";

const find = (href: string) => ALL_NAV.find((i) => i.href === href)!;

/**
 * Flat sections either side of the centred wordmark. The bar measures the space it really has
 * (screen width, display scaling and the buttons on the right) and shows as many pages as fit,
 * in priority order (tier 1 first); the rest move into "More". Nothing overlaps at any width.
 */
type Entry = { label: string; item: NavItem; tier: 1 | 2 | 3 };
const LEFT: Entry[] = [
  { label: "Dashboard", item: find("/dashboard"), tier: 1 },
  { label: "Journal", item: find("/journal"), tier: 1 },
  { label: "Daily", item: find("/daily-journal"), tier: 2 },
  { label: "Showcase", item: find("/showcase"), tier: 3 },
  { label: "Community", item: find("/feed"), tier: 2 },
  { label: "Strategy", item: find("/strategies"), tier: 3 },
  { label: "Study", item: find("/study"), tier: 2 },
];
const RIGHT: Entry[] = [
  { label: "Analytics", item: find("/analytics"), tier: 1 },
  { label: "Psychology", item: find("/psychology"), tier: 3 },
  { label: "Accounts", item: find("/accounts"), tier: 2 },
  { label: "Prop firms", item: find("/prop-firms"), tier: 2 },
  { label: "AI", item: find("/ai"), tier: 1 },
  { label: "Reports", item: find("/reports"), tier: 3 },
];
const ALL = [...LEFT, ...RIGHT];
/** Most important first: tier, then position in the bar. */
const PRIORITY = [...ALL].sort((a, b) => a.tier - b.tier || ALL.indexOf(a) - ALL.indexOf(b));
const ALWAYS_MORE = [find("/orderflow"), find("/weekly-review"), find("/performance-score"), find("/account-history"), find("/verses"), find("/connect"), find("/plus")];

/** Which pages fit in the bar. Starts with all of them (to measure), then keeps only what fits. */
function useFit() {
  const row = useRef<HTMLDivElement>(null);
  const widths = useRef<Map<string, number>>(new Map());
  const [shown, setShown] = useState<Set<string> | null>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const fit = () => {
      const nav = el.querySelector<HTMLElement>("nav[aria-label='Primary']");
      const logo = el.querySelector<HTMLElement>("[data-bar='logo']");
      const right = el.querySelector<HTMLElement>("[data-bar='right']");
      const fixed = el.querySelectorAll<HTMLElement>("[data-bar='fixed']");
      if (!nav || !logo || !right) return;
      // Remember each page link's natural width (measured while it's shown).
      nav.querySelectorAll<HTMLElement>("[data-href]").forEach((a) => { if (a.offsetWidth) widths.current.set(a.dataset.href!, a.offsetWidth); });
      if (widths.current.size < ALL.length) { setShown(null); return; }
      const cs = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
        - logo.offsetWidth - right.offsetWidth - 2 * parseFloat(cs.columnGap || "16")
        - Array.from(fixed).reduce((n, f) => n + f.offsetWidth + 6, 0) - 16 /* nav padding, border and breathing room */;
      let used = 0;
      const next = new Set<string>();
      for (const e of PRIORITY) {
        const w = (widths.current.get(e.item.href) ?? 120) + 2;
        if (used + w > room) break;
        used += w;
        next.add(e.item.href);
      }
      setShown((prev) => (prev && prev.size === next.size && [...next].every((h) => prev.has(h)) ? prev : next));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    const right = el.querySelector<HTMLElement>("[data-bar='right']");
    if (right) ro.observe(right);
    const nav = el.querySelector<HTMLElement>("nav[aria-label='Primary']");
    if (nav) ro.observe(nav);
    document.fonts?.ready.then(fit);
    return () => ro.disconnect();
  }, []);
  return { row, shown };
}

export function TopNav() {
  const pathname = usePathname();
  const prefs = useUI();
  const name = useLedgr((s) => s.settings.displayName);
  const { row, shown } = useFit();
  const isShown = (e: Entry) => !shown || shown.has(e.item.href);
  const more = [...ALL.filter((e) => !isShown(e)).map((e) => e.item), ...ALWAYS_MORE];
  return (
    <header className="sticky top-0 z-30 border-b border-line-soft bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl glass-panel">
      <div ref={row} className="flex h-16 items-center gap-4 px-5">
        <Link href="/dashboard" data-bar="logo" className="shrink-0 text-text" aria-label="Ledgr home"><LogoMark size={28} /></Link>

        <nav aria-label="Primary" className="mx-auto flex min-w-0 items-center gap-0.5 rounded-full border border-line-soft bg-card/80 p-1 shadow-[0_8px_30px_-18px_rgba(0,0,0,0.6)]">
          {LEFT.map((e) => <TopLink key={e.item.href} item={e.item} label={e.label} active={isActive(pathname, e.item)} className={isShown(e) ? "flex" : "hidden"} />)}
          <Link href="/dashboard" aria-label="Ledgr" data-bar="fixed" className="mx-1.5 whitespace-nowrap px-1 text-[15px] font-semibold tracking-[0.2em] text-text xl:mx-2.5 xl:text-[16px]">LEDGR</Link>
          {RIGHT.map((e) => <TopLink key={e.item.href} item={e.item} label={e.label} active={isActive(pathname, e.item)} className={isShown(e) ? "flex" : "hidden"} />)}
          <div data-bar="fixed"><TopMenu label="More" entries={more.map((item) => ({ item, className: "flex" }))} pathname={pathname} /></div>
        </nav>

        <div data-bar="right" className="flex shrink-0 items-center gap-1">
          <IconButton label="Search (Ctrl K)" onClick={() => setPalette(true)}><Search size={17} /></IconButton>
          <IconButton label={prefs.hideMoney ? "Show amounts" : "Hide amounts (R stays visible)"} aria-pressed={prefs.hideMoney} onClick={() => setUI({ hideMoney: !prefs.hideMoney })}>
            {prefs.hideMoney ? <EyeOff size={17} /> : <Eye size={17} />}
          </IconButton>
          <NotificationsButton />
          {!prefs.rail && <IconButton label="Show today's session panel" className="hidden xl:grid" onClick={() => setUI({ rail: true })}><PanelRightOpen size={17} /></IconButton>}
          <Button size="sm" icon={<Upload size={15} />} onClick={openImport} className="ml-1 h-9 rounded-full" aria-label="Import CSV trades"><span className="hidden min-[1800px]:inline">Import CSV</span></Button>
          <Button variant="accent" size="sm" icon={<Plus size={15} />} onClick={openQuickLog} className="ml-1 h-9 rounded-full" aria-keyshortcuts="n" aria-label="Quick Log"><span className="hidden xl:inline">Quick Log</span></Button>
          <Link href="/settings" aria-label="Settings and profile" className="ml-1 flex items-center gap-2.5 rounded-full py-1 pl-2 pr-1 transition-colors hover:bg-card-2">
            <span className="hidden max-w-[120px] truncate text-[13.5px] font-medium text-text min-[1800px]:inline">{name || "Your profile"}</span>
            <Avatar size={32} active={pathname.startsWith("/settings")} />
          </Link>
        </div>
      </div>
    </header>
  );
}

function TopLink({ item, label, active, className }: { item: NavItem; label: string; active: boolean; className?: string }) {
  const Icon = item.icon;
  const plan = usePlan();
  const locked = plan === "free" && PLAN_PAGES[item.href];
  return (
    <Link href={item.href} data-href={item.href} aria-current={active ? "page" : undefined} data-active={active || undefined}
      className={cx(className ?? "flex", "h-9 items-center gap-2 whitespace-nowrap rounded-full px-3 text-[13.5px] transition-colors", active ? "bg-card-2 text-text shadow-sm" : "text-text-2 hover:text-text")}>
      <Icon size={15} strokeWidth={1.75} className={cx("hidden min-[1800px]:block", active ? "text-text" : "text-muted")} />
      {label}
      {locked && <Lock size={11} className="-ml-0.5 text-muted" aria-hidden />}
    </Link>
  );
}

function TopMenu({ label, entries, pathname }: { label: string; entries: { item: NavItem; className: string }[]; pathname: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openedBy = useRef<"hover" | "click" | null>(null);
  // Highlight only for pages that always live in this menu (others have their own link at wide widths).
  const active = entries.some((e) => e.className === "flex" && isActive(pathname, e.item));
  const plan = usePlan();

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const hoverOpen = () => { if (timer.current) clearTimeout(timer.current); if (!open) openedBy.current = "hover"; setOpen(true); };
  // A click after hovering keeps the menu open (and pins it); a second click closes it.
  const onClick = () => {
    if (!open || openedBy.current === "hover") { openedBy.current = "click"; setOpen(true); }
    else { openedBy.current = null; setOpen(false); }
  };
  const hoverClose = () => { timer.current = setTimeout(() => setOpen(false), 140); };

  return (
    <div ref={ref} className="relative" onMouseEnter={hoverOpen} onMouseLeave={hoverClose}>
      <button type="button" aria-expanded={open} aria-haspopup="true" data-active={active || undefined} onClick={onClick}
        className={cx("flex h-9 items-center gap-2 whitespace-nowrap rounded-full px-3.5 text-[13.5px] transition-colors", active ? "bg-card-2 text-text shadow-sm" : "text-text-2 hover:text-text")}>
        {label}
        <ChevronDown size={13} className={cx("text-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="animate-modal absolute right-0 top-11 z-50 w-60 rounded-2xl border border-line bg-card p-1.5 shadow-2xl" role="menu">
          {entries.map(({ item: i, className }) => {
            const I = i.icon;
            const on = isActive(pathname, i);
            return (
              <Link key={i.href} href={i.href} role="menuitem" aria-current={on ? "page" : undefined}
                className={cx(className, "items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] transition-colors", on ? "bg-card-2 text-text" : "text-text-2 hover:bg-card-2/60 hover:text-text")}>
                <I size={16} strokeWidth={1.75} className={on ? "text-text" : "text-muted"} /><span className="flex-1">{i.label}</span>{plan === "free" && PLAN_PAGES[i.href] && <PlusTag level={PLAN_PAGES[i.href]} />}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
