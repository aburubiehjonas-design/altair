import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { pendingAdvanceCount } from "@/lib/services/team/payroll-deductions";
import { PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { SubNav } from "@/components/shell/sub-nav";
import { RegisterSubPages } from "@/components/shell/sub-pages";
import { PASTILLES_MAX } from "@/components/ui/choix-restaurant";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { RestaurantLink } from "@/components/ui/restaurant-link";

export type RhTab =
  | "surveiller"
  | "fin"
  | "controle"
  | "affichages"
  | "duerp"
  | "presence"
  | "conges"
  | "bande"
  | "acomptes"
  | "bulletins"
  | "absences"
  | "masse"
  | "objectifs"
  | "entretiens"
  | "transports"
  | "trames";
const TABS: {
  key: RhTab;
  href: string;
  label: string;
  sensitive?: boolean;
  payroll?: boolean;
  manage?: boolean;
  clock?: boolean;
  compliance?: boolean;
  /** Compte sans le menu Administratif (chef) : l'affichage reste joignable depuis RH. */
  noAdmin?: boolean;
}[] = [
  { key: "surveiller", href: "/rh", label: "À faire" },
  { key: "fin", href: "/rh/fin-de-mois", label: "Vérifier et envoyer", clock: true },
  { key: "presence", href: "/rh/presence", label: "Feuille de présence" },
  { key: "controle", href: "/rh/controle", label: "Contrôle URSSAF" },
  { key: "affichages", href: "/administratif/affichage", label: "Affichage obligatoire", noAdmin: true },
  { key: "duerp", href: "/rh/duerp", label: "DUERP", compliance: true },
  { key: "conges", href: "/rh/conges", label: "Congés payés" },
  { key: "bande", href: "/rh/bande-heures", label: "Bande d'heures" },
  { key: "transports", href: "/rh/transports", label: "Navigo et transports" },
  { key: "acomptes", href: "/rh/acomptes", label: "Acomptes", sensitive: true },
  { key: "bulletins", href: "/rh/bulletins", label: "Bulletins de paie", sensitive: true },
  { key: "absences", href: "/rh/absences", label: "Absences" },
  { key: "masse", href: "/rh/masse-salariale", label: "Masse salariale", payroll: true },
  { key: "objectifs", href: "/rh/objectifs", label: "Objectifs" },
  { key: "trames", href: "/rh/trames", label: "Trames de contrat" },
];

/** Les groupes d'onglets (v0.431, audit R-04 ; « Contrats » v0.663, trames de l'établissement). */
const GROUPS: { key: string; label: string; keys: RhTab[] }[] = [
  { key: "faire", label: "À faire", keys: ["surveiller"] },
  { key: "mois", label: "Fin de mois", keys: ["fin", "transports", "presence", "bulletins", "acomptes"] },
  { key: "conges", label: "Congés et absences", keys: ["conges", "absences", "bande"] },
  { key: "controle", label: "Contrôle", keys: ["controle", "affichages", "duerp"] },
  { key: "contrats", label: "Contrats", keys: ["trames"] },
  { key: "masse", label: "Masse salariale", keys: ["masse", "objectifs"] },
];

/**
 * En-tête du sous-menu RH (v0.295, maquette validée le 08/12/2026) : titre « RH · onglet », phrase d'explication,
 * onglets en pastilles avec le nombre d'alertes et de demandes d'acompte à traiter. Le restaurant choisi suit d'un onglet à l'autre.
 */
export async function RhShell({
  ctx,
  est,
  ests,
  active,
  title,
  description,
  watchCount,
  children,
}: {
  ctx: AccessContext;
  est: { id: string; name: string };
  ests: { id: string; name: string }[];
  active: RhTab;
  title: string;
  description: string;
  watchCount?: number;
  children: ReactNode;
}) {
  const sensitive = hasPermission(ctx, "team.sensitive"),
    manage = hasPermission(ctx, "team.manage");
  const pending = sensitive ? await pendingAdvanceCount(ctx, est.id) : 0;
  const q = `?e=${est.id}`;
  const page = TABS.find((t) => t.key === active)?.href ?? "/rh";
  const visible = TABS.filter(
    (t) =>
      (!t.sensitive || sensitive) &&
      (!t.payroll || rhPayrollVisible(ctx)) &&
      (!t.manage || manage) &&
      (!t.clock || canReadPayroll(ctx)) &&
      // Le DUERP s'ouvre aussi sans accès à l'équipe (lecture seule) : les autres onglets menaient à « Accès refusé ».
      (t.compliance ? hasPermission(ctx, "compliance.view") : hasPermission(ctx, "team.view")) &&
      (!t.noAdmin || !hasPermission(ctx, "compliance.view")),
  );
  const groups = GROUPS.map((g) => ({
    ...g,
    tabs: g.keys.map((k) => visible.find((t) => t.key === k)).filter((t): t is (typeof TABS)[number] => !!t),
  }))
    .map((g) => (g.key === "masse" && !g.tabs.some((t) => t.key === "masse") ? { ...g, label: "Objectifs" } : g))
    .filter((g) => g.tabs.length);
  const activeGroup = groups.find((g) => g.tabs.some((t) => t.key === active)) ?? groups[0]!;
  const badge = (n: number | undefined) =>
    n ? (
      <span
        className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-ko-bright px-1.5 text-xs font-bold text-white"
        data-badge
      >
        {n}
      </span>
    ) : null;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title={`RH · ${title}`}
        description={description}
        actions={
          ests.length > PASTILLES_MAX ? (
            // Grand groupe : 60 pastilles poussaient la page un écran plus bas (audit 360°, C07-126).
            <EstablishmentPicker action={page} establishments={ests} selected={est.id} />
          ) : ests.length > 1 ? (
            <div className="flex flex-wrap gap-1.5">
              {ests.map((x) => (
                <RestaurantLink
                  key={x.id}
                  href={`${page}?e=${x.id}`}
                  aria-current={x.id === est.id ? "true" : undefined}
                  className={cn(
                    "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 font-semibold",
                    x.id === est.id
                      ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                      : "border-border text-muted hover:text-fg",
                  )}
                >
                  {x.name}
                </RestaurantLink>
              ))}
            </div>
          ) : undefined
        }
      />
      {/* Une seule navigation (UX lot 2b) : à l'ordinateur, les groupes et leurs pages s'affichent dans la colonne de gauche, sous « RH » ;
          au téléphone, un bouton « Page ▾ » liste toutes les pages RH. Les pastilles ne restent que si la colonne est repliée en icônes. */}
      <RegisterSubPages
        label="Sections RH"
        items={groups.map((g) => ({
          href: `${g.tabs[0]!.href}${q}`,
          label: g.label,
          match: g.tabs.map((t) => t.href),
          exact: true,
          badge: g.key === "faire" ? watchCount : g.tabs.some((t) => t.key === "acomptes") ? pending : undefined,
        }))}
      />
      {activeGroup.tabs.length > 1 && (
        <RegisterSubPages
          label={activeGroup.label}
          depth={1}
          items={activeGroup.tabs.map((t) => ({
            href: `${t.href}${q}`,
            label: t.label,
            match: [t.href],
            exact: true,
            badge: t.key === "acomptes" ? pending : undefined,
          }))}
        />
      )}
      <SubNav
        register={false}
        label="Pages RH"
        items={groups
          .flatMap((g) => g.tabs)
          .map((t) => ({
            href: `${t.href}${q}`,
            label: t.label,
            match: [t.href],
            exact: true,
            badge: t.key === "surveiller" ? watchCount : t.key === "acomptes" ? pending : undefined,
          }))}
      />
      {/* v0.431 (audit R-04) : 13 onglets rangés en 5 groupes ; les pages du groupe ouvert en petites pastilles dessous. */}
      <div className="page-subnav hidden">
        <nav
          aria-label="Sections RH"
          className="mb-2 -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 print:hidden lg:mx-0 lg:px-0"
          data-rh-tabs
        >
          {groups.map((g) => (
            <Link
              key={g.key}
              href={`${g.tabs[0]!.href}${q}`}
              aria-current={g.key === activeGroup.key ? "page" : undefined}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 font-semibold transition-colors",
                g.key === activeGroup.key
                  ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                  : "border-border bg-surface text-fg hover:bg-surface-2",
              )}
            >
              {g.label}
              {g.key === "faire" ? badge(watchCount) : g.tabs.some((t) => t.key === "acomptes") ? badge(pending) : null}
            </Link>
          ))}
        </nav>
        {activeGroup.tabs.length > 1 ? (
          <nav
            aria-label={activeGroup.label}
            className="mb-6 -mx-4 flex gap-1 overflow-x-auto px-4 print:hidden lg:mx-0 lg:px-0"
            data-rh-subtabs
          >
            {activeGroup.tabs.map((t) => (
              <Link
                key={t.key}
                href={`${t.href}${q}`}
                aria-current={t.key === active ? "page" : undefined}
                className={cn(
                  "inline-flex h-10 shrink-0 items-center rounded-full px-3 text-meta font-semibold",
                  t.key === active ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                {t.label}
                {t.key === "acomptes" ? badge(pending) : null}
              </Link>
            ))}
          </nav>
        ) : (
          <div className="mb-4" />
        )}
      </div>
      {/* Un texte commencé pour un restaurant ne doit pas rester à l'écran d'un autre, ni y être enregistré (C07-129). */}
      <Fragment key={est.id}>{children}</Fragment>
    </>
  );
}

/**
 * RH › Masse salariale (v0.386) : visible avec les données sensibles de l'équipe (RH, direction, comptable) ou la Finance
 * (gérant), comme le service `getPayrollTracking`.
 */
export function rhPayrollVisible(ctx: AccessContext): boolean {
  return hasPermission(ctx, "team.sensitive") || hasPermission(ctx, "finance.view");
}

/** Restaurant choisi (paramètre e) parmi ceux accessibles. */
export function pickEstablishment<T extends { id: string }>(ests: T[], selection: string): T | undefined {
  return ests.find((e) => e.id === selection) ?? ests[0];
}
