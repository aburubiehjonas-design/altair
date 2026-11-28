import Link from "next/link";
import { Bell, Circle, type LucideIcon, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Palette, Plug, Receipt, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Timer, TrendingUp, Truck, Users, Workflow, Wrench } from "lucide-react";
import { MODULES, type ModuleDef } from "@/lib/modules/registry";
import { AltairWordmark } from "@/components/brand/logo";
import { CURRENT_RELEASE } from "@/lib/releases";
import { WhatsNewLink } from "./whats-new";

const GROUPS: ModuleDef["group"][] = ["Pilotage", "Finance", "Opérations", "Équipe", "Clients", "Croissance", "Système"];

const ICONS: Record<string, LucideIcon> = { Bell, BookOpen, Boxes, Briefcase, CalendarCheck, CalendarRange, ChefHat, Contact, FileBarChart, FileSignature, FolderOpen, Landmark, LayoutDashboard, LayoutGrid, LineChart, ListChecks, Mail, Megaphone, Network, PackageSearch, Palette, Plug, Receipt, Settings, Share2, ShieldCheck, ShoppingCart, Sparkles, Star, Timer, TrendingUp, Truck, Users, Workflow, Wrench };

function Icon({ name }: { name: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className="h-4 w-4 shrink-0" aria-hidden />;
}

export function Sidebar({ activePath }: { activePath: string }) {
  return (
    <nav aria-label="Navigation principale" className="flex h-full flex-col">
      <Link href="/" className="flex h-16 items-center px-5"><AltairWordmark /></Link>
      <div className="border-b border-border px-3 pb-2"><WhatsNewLink version={CURRENT_RELEASE.version} active={activePath.startsWith("/nouveautes")} /></div>
      <div className="flex-1 overflow-y-auto px-3 pb-6">
        {GROUPS.map((g) => (
          <div key={g} className="mt-4">
            <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted/70">{g}</p>
            <ul>
              {MODULES.filter((m) => m.group === g).map((m) => {
                const active = m.href === "/" ? activePath === "/" : activePath.startsWith(m.href);
                const started = m.status !== "not_started";
                return (
                  <li key={m.slug}>
                    <Link
                      href={m.href}
                      aria-current={active ? "page" : undefined}
                      className={`group flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${active ? "bg-accent-soft text-fg" : started ? "text-fg/85 hover:bg-surface-2" : "text-muted hover:bg-surface-2 hover:text-fg/80"}`}
                    >
                      <span className={active ? "text-accent" : ""}><Icon name={m.icon} /></span>
                      <span className="flex-1 truncate">{m.label}</span>
                      {!started && <span className="text-[9px] font-medium text-muted/60" title={`Prévu en phase ${m.phase}`}>P{m.phase}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <p className="border-t border-border px-5 py-3 text-[10px] leading-snug text-muted">Tout voir. Tout comprendre.<br />Tout anticiper.</p>
    </nav>
  );
}
