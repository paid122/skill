import {
  BarChart3, BookMarked, ShieldCheck, BookOpen, Brain, CalendarDays, ClipboardList, FileText, Gauge, GraduationCap, History,
  Activity, Gem, LayoutDashboard, Link2, type LucideIcon, NotebookPen, Settings, Sparkles, SquareLibrary, Trophy, Users, Wallet,
} from "lucide-react";

export interface NavItem { href: string; label: string; icon: LucideIcon; match?: string[] }
export interface NavGroup { label: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  { label: "Overview", items: [{ href: "/dashboard", label: "Dashboard", icon: LayoutDashboard }] },
  {
    label: "Journal",
    items: [
      { href: "/journal", label: "Trade Journal", icon: NotebookPen },
      { href: "/daily-journal", label: "Daily Journal", icon: CalendarDays },
      { href: "/weekly-review", label: "Weekly Review", icon: ClipboardList },
      { href: "/showcase", label: "Showcase", icon: Trophy },
      { href: "/feed", label: "Community", icon: Users, match: ["/feed"] },
    ],
  },
  {
    label: "Performance",
    items: [
      { href: "/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/psychology", label: "Psychology", icon: Brain },
      { href: "/strategies", label: "Strategies", icon: SquareLibrary },
      { href: "/performance-score", label: "Performance Score", icon: Gauge },
      { href: "/orderflow", label: "Order Flow", icon: Activity },
    ],
  },
  {
    label: "Accounts",
    items: [
      { href: "/accounts", label: "Account Desk", icon: Wallet, match: ["/accounts"] },
      { href: "/prop-firms", label: "Prop firms", icon: ShieldCheck },
      { href: "/account-history", label: "Account History", icon: History },
    ],
  },
  {
    label: "Learning",
    items: [
      { href: "/study", label: "Study Room", icon: GraduationCap },
      { href: "/verses", label: "Verse Library", icon: BookOpen },
    ],
  },
  { label: "Intelligence", items: [{ href: "/ai", label: "MatrixX AI", icon: Sparkles }, { href: "/plus", label: "LEDGR+", icon: Gem }, { href: "/connect", label: "Connected apps", icon: Link2 }] },
  {
    label: "Personal",
    items: [
      { href: "/reports", label: "Reports", icon: FileText },
      { href: "/settings", label: "Settings", icon: Settings, match: ["/settings"] },
    ],
  },
];

export const ALL_NAV = NAV.flatMap((g) => g.items);

export const MOBILE_PRIMARY: NavItem[] = [
  ALL_NAV.find((i) => i.href === "/dashboard")!,
  ALL_NAV.find((i) => i.href === "/journal")!,
  ALL_NAV.find((i) => i.href === "/analytics")!,
  ALL_NAV.find((i) => i.href === "/daily-journal")!,
];

export function isActive(pathname: string, item: NavItem) {
  if (pathname === item.href) return true;
  return (item.match ?? [item.href]).some((m) => pathname.startsWith(m + "/")) || pathname.startsWith(item.href + "/");
}

export function titleFor(pathname: string) {
  const item = ALL_NAV.find((i) => isActive(pathname, i));
  return item?.label ?? "Ledgr";
}

export { BookMarked };

/** Pages that need a paid plan (shown with a small tag in the menu for Free users). */
export const PLAN_PAGES: Record<string, "plus" | "pro"> = { "/orderflow": "pro", "/connect": "pro", "/analytics": "plus", "/psychology": "plus", "/performance-score": "plus", "/weekly-review": "plus" };
