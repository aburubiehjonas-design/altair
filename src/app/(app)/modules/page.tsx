import Link from "next/link";
import type { Metadata } from "next";
import {
  BriefcaseBusiness,
  CalendarCheck,
  CalendarRange,
  ChevronRight,
  LayoutDashboard,
  LineChart,
  Megaphone,
  PackageSearch,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import {
  visibleModules,
  MODULE_STATUSES,
  MODULE_STATUS_HELP,
  MODULE_STATUS_LABEL,
  type ModuleStatus,
} from "@/lib/modules/registry";
import { Badge, Card, PageHeader } from "@/components/ui/primitives";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { menuCategories } from "../menu-categories";
import { MODULE_PAGES } from "@/lib/search/pages";
import type { CategoryTone, NavCategory } from "@/lib/shell/categories";
import { droitsEnPlus } from "@/lib/auth/droits-des-pages";
import { hasPermission, type Permission } from "@/lib/auth/permissions";

/** Pages d'un module en une ligne (« et 2 autres » au-delà de 6) ; le HACCP, une seule entrée, montre ses écrans. */
function pagesOf(c: NavCategory, can: (permission: string) => boolean) {
  const labels = [
    ...c.entries.filter((e) => e.label !== c.label).map((e) => e.label),
    ...c.entries.flatMap((e) =>
      (MODULE_PAGES[e.href] ?? [])
        .filter((x) => can(x.permission) && droitsEnPlus(x.href).every(can))
        .map((x) => x.label),
    ),
  ];
  const more = labels.length - 6;
  return (
    labels.slice(0, 6).join("\u00a0· ") +
    (more > 0 ? `\u00a0· et\u00a0${more}\u00a0${more > 1 ? "autres" : "autre"}` : "")
  );
}

const ICONS: Partial<Record<CategoryTone, LucideIcon>> = {
  pilotage: LayoutDashboard,
  haccp: ShieldCheck,
  rh: CalendarRange,
  achats: PackageSearch,
  finance: LineChart,
  clients: CalendarCheck,
  marketing: Megaphone,
  administratif: BriefcaseBusiness,
};

/** Pastille du module, avec sa couleur et le même pictogramme que dans le menu. */
function ModuleIcon({ code }: { code: CategoryTone }) {
  const Icon = ICONS[code] ?? LayoutDashboard;
  return (
    <span
      aria-hidden
      className="grid h-10 w-10 shrink-0 place-items-center rounded-lg"
      style={{ background: `var(--mod-${code}-soft)`, color: `var(--mod-${code})` }}
    >
      <Icon className="h-5 w-5" />
    </span>
  );
}

export const metadata: Metadata = { title: "État des modules" };

const TONE: Record<ModuleStatus, "neutral" | "accent" | "success" | "warning" | "info"> = {
  not_developed: "neutral",
  in_development: "info",
  developed: "info",
  awaiting_api: "warning",
  awaiting_regulatory: "warning",
  tested: "accent",
  production: "success",
};

/** État de chaque module, lu dans le registre (src/lib/modules/registry.ts) : les 7 statuts du cahier des charges. */
export default async function ModulesPage() {
  const s0 = await requirePage();
  // Seuls les modules proposés à ce compte (packs choisis, Finance et Pilotage masqués pour l'instant).
  const view = viewOf(s0.org);
  const list = visibleModules().filter((m) => moduleVisible(m.slug, view));
  const counts = MODULE_STATUSES.map((s) => ({ s, n: list.filter((m) => m.status === s).length })).filter(
    (c) => c.n > 0,
  );
  // Audit total v0.700 AX-02 (v0.702) : les statuts de développement (« Développée », « Testée », phases, §) sont
  // internes ; un restaurant voit seulement ses modules, ouverts ou pas encore disponibles. L'admin ALTAIR garde tout.
  // Audit 100/100 C-13 : « Mes modules » = les modules du menu (HACCP, RH & Planning, Achats…), pas les 40 sous-pages
  // du registre ; chaque module liste ses pages, toutes ouvrables par ce compte.
  if (!s0.user.platformAdmin) {
    const mine = (await menuCategories(s0)).filter((c) => c.code !== "reglages" && c.code !== "espace");
    return (
      <>
        <PageHeader title="Mes modules" meta="Les modules affichés pour vous. Touchez un module pour l'ouvrir." />
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-modules-client>
          {mine.map((c) => (
            <li key={c.code}>
              <Link
                href={c.href}
                className="flex h-full items-start gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-5 no-underline shadow-xs transition-colors hover:border-border-strong"
              >
                <ModuleIcon code={c.code} />
                <span className="min-w-0 flex-1">
                  <span className="block text-lead font-semibold text-fg">{c.label}</span>
                  <span className="mt-1 block text-meta text-muted">
                    {pagesOf(c, (p) => hasPermission(s0.ctx, p as Permission))}
                  </span>
                </span>
                <ChevronRight aria-hidden className="h-4 w-4 shrink-0 self-center text-muted" />
              </Link>
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <>
      <PageHeader
        eyebrow="Suivi du développement"
        title="État des modules"
        description="Chaque module affiche son statut réel, issu du registre d'ALTAIR. Un module « Non développée » n'a qu'une page d'information."
      />
      <Card className="mb-6">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {MODULE_STATUSES.map((s) => (
            <li key={s} className="flex flex-col items-start gap-1 sm:flex-row sm:gap-2">
              <Badge tone={TONE[s]}>{MODULE_STATUS_LABEL[s]}</Badge>
              <span className="text-muted">{MODULE_STATUS_HELP[s]}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-muted">
          {counts.map((c) => `${MODULE_STATUS_LABEL[c.s]} : ${c.n}`).join(" · ")}
        </p>
      </Card>
      <Card>
        <ul className="divide-y divide-border">
          {list.map((m) => (
            <li key={m.slug} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3">
              <Link href={m.href} className="font-medium text-fg hover:text-accent max-sm:w-full sm:w-64 sm:shrink-0">
                {m.label}
              </Link>
              <Badge tone={TONE[m.status]} title={MODULE_STATUS_HELP[m.status]}>
                {MODULE_STATUS_LABEL[m.status]}
              </Badge>
              <span className="text-xs text-muted">
                {m.group} · phase {m.phase} · §{m.specSection}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
