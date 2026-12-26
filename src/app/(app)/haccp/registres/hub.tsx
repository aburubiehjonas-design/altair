"use client";
import Link from "next/link";
import { useResteIci } from "@/components/ui/lien-ici";
import { pageAt } from "@/lib/home/briefing";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";
import {
  BookOpenCheck,
  Bug,
  CalendarCheck,
  CalendarClock,
  ChevronRight,
  ClipboardList,
  Clock,
  CookingPot,
  Droplets,
  FileDown,
  FileUp,
  FlaskConical,
  FolderOpen,
  Gauge,
  ListChecks,
  Printer,
  QrCode,
  Refrigerator,
  ScanBarcode,
  ScrollText,
  Search,
  Settings2,
  ShieldCheck,
  Siren,
  Snowflake,
  TabletSmartphone,
  Thermometer,
  ThermometerSnowflake,
  UserCheck,
  WheatOff,
  Wifi,
  X,
} from "lucide-react";
import { HACCP_REGISTER_GROUPS, type HaccpHubGroupCode } from "@/lib/haccp/sections";
import { filterHub, toFixCount, type HubGroup, type HubStatus, type HubTone, type HubView } from "@/lib/haccp/hub";
import { cn } from "@/components/ui/cn";
import { buttonClass } from "@/components/ui/primitives";

/** Une icône par page : on reconnaît l'entrée avant de lire son nom. */
const ICONS: Record<string, LucideIcon> = {
  "/haccp/temperatures": Thermometer,
  "/haccp/checklists": ListChecks,
  "/haccp/huiles": Droplets,
  "/haccp/refroidissement": ThermometerSnowflake,
  "/haccp/temperatures-produit": CookingPot,
  "/haccp/tracabilite": ScanBarcode,
  "/haccp/allergenes": WheatOff,
  "/haccp/etiquettes": Printer,
  "/haccp/decongelation": Snowflake,
  "/haccp/thermometres": Gauge,
  "/haccp/alerte": Siren,
  "/haccp/nuisibles": Bug,
  "/haccp/laboratoire": FlaskConical,
  "/haccp/personnel": UserCheck,
  "/haccp/visite-blanche": ShieldCheck,
  "/haccp/suivi": CalendarCheck,
  "/haccp/historique": ScrollText,
  "/haccp/pms": BookOpenCheck,
  "/haccp/dossier": FileDown,
  "/haccp/controleur": QrCode,
  "/haccp/equipements": Refrigerator,
  "/haccp/etiquettes/conservation": CalendarClock,
  "/haccp/heures": Clock,
  "/haccp/sondes": Wifi,
  "/haccp/appareils": TabletSmartphone,
  "/haccp/importer": FileUp,
};

/** Une couleur douce par groupe : on sait dans quelle partie on est d'un coup d'œil (l'état, lui, se lit à la pastille). */
const GROUP_LOOK: Record<HaccpHubGroupCode, { icon: LucideIcon; chip: string; line: string }> = {
  registres: { icon: ClipboardList, chip: "bg-emerald-600/12 text-emerald-700", line: "bg-emerald-600" },
  dossier: { icon: FolderOpen, chip: "bg-sky-600/12 text-sky-700", line: "bg-sky-600" },
  reglages: { icon: Settings2, chip: "bg-slate-500/12 text-slate-700", line: "bg-slate-500" },
};

/** Pastilles pleines pour ce qui est à reprendre (lisible de loin, comme les tuiles HACCP), discrètes sinon. */
const BADGE: Record<HubTone, string> = {
  danger: "bg-danger text-white",
  warning: "bg-warning text-white",
  neutral: "bg-surface-2 text-muted",
  success: "bg-success/12 text-success",
};
const LAST_KEY = "altair:haccp:derniere-page";
const VIEW_KEY = "altair:haccp:vue";
const STORE_EVENT = "altair:haccp-hub";
const subscribeStore = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(STORE_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(STORE_EVENT, cb);
  };
};
const readStore = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const writeStore = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* stockage indisponible */
  }
  window.dispatchEvent(new Event(STORE_EVENT));
};

export function HaccpHub({
  allowed,
  statuses,
  statusFor,
  computedAt,
  notEvaluated = [],
}: {
  allowed: string[];
  statuses: Record<string, HubStatus> | null;
  statusFor?: string;
  computedAt?: string;
  notEvaluated?: string[];
}) {
  const router = useRouter();
  const inputId = useId();
  const [query, setQuery] = useState("");
  // Vue choisie et dernière page ouverte : gardées sur l'appareil, lues sans écart entre serveur et navigateur.
  const last = useSyncExternalStore(
    subscribeStore,
    () => readStore(LAST_KEY),
    () => null,
  );
  const stored = useSyncExternalStore(
    subscribeStore,
    () => readStore(VIEW_KEY),
    () => null,
  ) as HubView | null;
  const view: HubView =
    stored && (stored === "tout" || stored === "a_reprendre" || HACCP_REGISTER_GROUPS.some((g) => g.code === stored))
      ? stored
      : "tout";
  const choose = (v: HubView) => writeStore(VIEW_KEY, v);
  const resteIci = useResteIci();
  // Vue « Tous » : l'entrée à reprendre s'ouvre sur le restaurant en cause (C11-099).
  const adresse = (href: string) => resteIci(pageAt(href, statuses?.[href]?.at));
  const remember = (href: string) => writeStore(LAST_KEY, href);

  const groups: HubGroup[] = useMemo(
    () =>
      HACCP_REGISTER_GROUPS.map((g) => ({
        code: g.code,
        title: g.title,
        subtitle: g.subtitle,
        items: g.items.filter((i) => allowed.includes(i.href)),
      })),
    [allowed],
  );
  const st = statuses ?? {};
  const toFix = toFixCount(st, allowed);
  // « À reprendre » choisi mais plus rien à reprendre : on revient à tout.
  const effective: HubView = view === "a_reprendre" && (!statuses || toFix === 0) ? "tout" : view;
  const shown = filterHub(groups, query, effective, st);
  const total = shown.reduce((n, g) => n + g.items.length, 0);
  const first = shown[0]?.items[0];

  const chips: { v: HubView; label: string; count: number; tone?: "warning" }[] = [
    { v: "tout", label: "Tout", count: allowed.length },
    ...groups.map((g) => ({
      v: g.code as HubView,
      label: g.code === "dossier" ? "Dossier" : g.title,
      count: g.items.length,
    })),
    ...(statuses && toFix > 0
      ? [{ v: "a_reprendre" as HubView, label: "À reprendre", count: toFix, tone: "warning" as const }]
      : []),
  ];

  return (
    <div className="space-y-6" data-haccp-hub>
      <div className="space-y-3">
        <div className="relative max-w-xl">
          <label htmlFor={inputId} className="sr-only">
            Chercher une page HACCP
          </label>
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            aria-hidden
          />
          <input
            id={inputId}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            enterKeyHint="go"
            onKeyDown={(e) => {
              if (e.key === "Enter" && first) {
                e.preventDefault();
                remember(first.href);
                router.push(adresse(first.href));
              }
              if (e.key === "Escape") setQuery("");
            }}
            placeholder="Chercher : huile, frigo, PDF…"
            className="h-12 w-full rounded-2xl border border-border bg-field pl-11 pr-11 text-body text-fg shadow-xs placeholder:text-muted focus:border-border-strong [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Effacer la recherche"
              className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-xl text-muted hover:bg-surface-2 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11"
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
        <div role="group" aria-label="Afficher" className="flex flex-wrap gap-2">
          {chips.map((c) => {
            const on = effective === c.v;
            return (
              <button
                key={c.v}
                type="button"
                aria-pressed={on}
                onClick={() => choose(c.v)}
                data-hub-view={c.v}
                className={cn(
                  "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-sm sm:gap-2 sm:px-3.5 font-semibold transition-colors pointer-coarse:min-h-11",
                  on ? "border-fg bg-fg text-surface" : "border-border bg-surface text-fg hover:border-border-strong",
                  !on && c.tone === "warning" && "border-warning/40 text-warning",
                )}
              >
                {c.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-xs tabular-nums",
                    on ? "bg-surface/20" : "bg-surface-2 text-muted",
                    !on && c.tone === "warning" && "bg-warning/12 text-warning",
                  )}
                >
                  {c.count}
                </span>
              </button>
            );
          })}
        </div>
        <p className={cn("text-meta text-muted", !query && !statusFor && "max-sm:hidden")} aria-live="polite">
          {query
            ? `${total} page${total > 1 ? "s" : ""} pour « ${query} »${first ? " · Entrée ouvre la première" : ""}`
            : statuses
              ? `Pastilles : l'état des 30 derniers jours${statusFor ? ` (${statusFor})` : ""}, d'après la visite blanche${computedAt ? `, calculé à ${computedAt}` : ""}.${notEvaluated.length ? ` Non évalué : ${notEvaluated.join(", ")}.` : ""}`
              : "Chaque page HACCP, rangée en trois parties."}
        </p>
      </div>

      {total === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-6 py-10 text-center">
          <p className="text-body font-semibold">Aucune page ne correspond</p>
          <p className="mt-1 text-sm text-muted">Essayez un autre mot, ou la recherche de tout ALTAIR (Ctrl K).</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              choose("tout");
            }}
            className={cn("mt-4", buttonClass("secondary"))}
          >
            Tout afficher
          </button>
        </div>
      ) : (
        shown.map((g) => {
          const look = GROUP_LOOK[g.code];
          return (
            <section key={g.code} aria-labelledby={`hub-${g.code}`} data-hub-group={g.code}>
              <div className="mb-3 flex items-center gap-3">
                <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-xl", look.chip)}>
                  <look.icon className="h-5 w-5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 id={`hub-${g.code}`} className="flex items-center gap-2 text-base font-semibold text-fg">
                    {g.title}
                    <span className="text-sm font-medium text-muted tabular-nums">{g.items.length}</span>
                  </h2>
                  <p className="text-meta text-muted max-sm:hidden">{g.subtitle}</p>
                </div>
              </div>
              <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {g.items.map((i) => {
                  const Icon = ICONS[i.href] ?? look.icon;
                  const s = st[i.href];
                  const isLast = last === i.href;
                  return (
                    <li key={i.href}>
                      <Link
                        href={adresse(i.href)}
                        onClick={() => remember(i.href)}
                        data-hub-item={i.href}
                        title={i.hint}
                        className={cn(
                          "lift group relative flex h-full min-h-14 sm:min-h-19 items-center gap-3 overflow-hidden rounded-2xl border border-border bg-surface py-3 pl-4 pr-3 shadow-xs touch-manipulation",
                          isLast && "border-accent/50 ring-2 ring-accent/20",
                        )}
                      >
                        <span className={cn("absolute inset-y-0 left-0 w-1", look.line)} aria-hidden />
                        <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", look.chip)}>
                          <Icon className="h-5 w-5" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-semibold leading-tight text-fg">{i.label}</span>
                            {s && (
                              <span
                                data-hub-status={s.tone}
                                className={cn(
                                  "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold leading-4",
                                  BADGE[s.tone],
                                )}
                              >
                                {s.label}
                              </span>
                            )}
                            {isLast && <span className="text-xs font-medium text-accent">Dernière ouverte</span>}
                          </span>
                          {/* HX-30 : au téléphone, le nom et l'icône suffisent (moins de 150 mots à lire) ; la phrase reste cherchable. */}
                          <span className="mt-0.5 line-clamp-2 text-meta leading-snug text-muted max-sm:hidden">
                            {i.hint}
                          </span>
                        </span>
                        <ChevronRight
                          className="h-4 w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5"
                          aria-hidden
                        />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
