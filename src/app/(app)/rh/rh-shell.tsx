import Link from "next/link";
import type { ReactNode } from "react";
import { canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { pendingAdvanceCount } from "@/lib/services/payroll-deductions";
import { PageHeader } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

export type RhTab = "surveiller" | "fin" | "controle" | "affichages" | "presence" | "conges" | "bande" | "acomptes" | "bulletins" | "absences" | "masse" | "objectifs" | "entretiens";
const TABS: { key: RhTab; href: string; label: string; sensitive?: boolean; payroll?: boolean; manage?: boolean; clock?: boolean }[] = [
  { key: "surveiller", href: "/rh", label: "À surveiller" },
  { key: "fin", href: "/rh/fin-de-mois", label: "Fin de mois", clock: true },
  { key: "presence", href: "/rh/presence", label: "Feuille de présence" },
  { key: "controle", href: "/rh/controle", label: "Contrôle URSSAF" },
  { key: "affichages", href: "/rh/affichages", label: "Affichage obligatoire" },
  { key: "conges", href: "/rh/conges", label: "Congés payés" },
  { key: "bande", href: "/rh/bande-heures", label: "Bande d'heures" },
  { key: "acomptes", href: "/rh/acomptes", label: "Acomptes", sensitive: true },
  { key: "bulletins", href: "/rh/bulletins", label: "Bulletins de paie", sensitive: true },
  { key: "absences", href: "/rh/absences", label: "Absences" },
  { key: "masse", href: "/rh/masse-salariale", label: "Masse salariale", payroll: true },
  { key: "objectifs", href: "/rh/objectifs", label: "Objectifs du planning" },
  // v0.389 : entretiens professionnels (contenu personnel : rôles qui gèrent l'équipe).
  { key: "entretiens", href: "/rh/entretiens", label: "Entretiens", manage: true },
];

/**
 * En-tête du sous-menu RH (v0.295, maquette validée le 08/12/2026) : titre « RH · onglet », phrase d'explication,
 * onglets en pastilles avec le nombre d'alertes et de demandes d'acompte à traiter. Le restaurant choisi suit d'un onglet à l'autre.
 */
export async function RhShell({ ctx, est, ests, active, title, description, watchCount, children }: {
  ctx: AccessContext; est: { id: string; name: string }; ests: { id: string; name: string }[]; active: RhTab; title: string; description: string;
  watchCount?: number; children: ReactNode;
}) {
  const sensitive = hasPermission(ctx, "team.sensitive"), manage = hasPermission(ctx, "team.manage");
  const pending = sensitive ? await pendingAdvanceCount(ctx, est.id) : 0;
  const q = `?e=${est.id}`;
  const badge = (n: number | undefined) => (n ? <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-[#C0262D] px-1.5 text-[11px] font-bold text-white" data-badge>{n}</span> : null);
  return (
    <>
      <PageHeader eyebrow="RH & Planning" title={`RH · ${title}`} description={description}
        actions={ests.length > 1 ? (
          <div className="flex flex-wrap gap-1.5">{ests.map((x) => (
            <Link key={x.id} href={`${TABS.find((t) => t.key === active)!.href}?e=${x.id}`} className={cn("rounded-full border px-3 py-1 text-xs font-semibold", x.id === est.id ? "border-accent bg-accent text-white" : "border-border text-muted hover:text-fg")}>{x.name}</Link>
          ))}</div>
        ) : undefined} />
      <nav aria-label="Sections RH" className="mb-6 flex flex-wrap gap-2 print:hidden" data-rh-tabs>
        {TABS.filter((t) => (!t.sensitive || sensitive) && (!t.payroll || rhPayrollVisible(ctx)) && (!t.manage || manage) && (!t.clock || canReadPayroll(ctx))).map((t) => (
          <Link key={t.key} href={`${t.href}${q}`} aria-current={t.key === active ? "page" : undefined}
            className={cn("inline-flex h-9 items-center rounded-full border px-4 text-sm font-semibold transition-colors", t.key === active ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:bg-surface-2")}>
            {t.label}{t.key === "surveiller" ? badge(watchCount) : t.key === "acomptes" ? badge(pending) : null}
          </Link>
        ))}
      </nav>
      {children}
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
