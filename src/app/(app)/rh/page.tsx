import { accord } from "@/lib/format/pluriel";
import { lienOuvrable } from "@/lib/auth/lien-ouvrable";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { fmtHours } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { EmptyState, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../scope-data";
import { RhShell, pickEstablishment } from "./rh-shell";

export const metadata: Metadata = { title: "RH · À faire" };

const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const TONE = {
  rouge: { row: "bg-ko-softer", dot: "bg-ko-bright" },
  orange: { row: "bg-wait-soft-2", dot: "bg-wait" },
  bleu: { row: "bg-navy-mist", dot: "bg-navy-2" },
} as const;

/** RH › À surveiller (v0.295) : tout ce qui demande une action, calculé seul depuis les fiches, contrats et planning. */
export default async function RhWatchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = pickEstablishment(scope.establishments, scope.selection);
  if (!est) return <EmptyState title="Aucun établissement" />;
  const today = todayParis();
  const { items, kpis } = await rhWatch(s.ctx, est.id, today);
  const month = MONTHS[Number(today.slice(5, 7)) - 1];
  const kpi = (value: string, label: string, key: string) => (
    <div className="rounded-tile bg-surface-2/70 p-4" data-kpi={key}>
      <p className="num text-2xl font-bold">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
  return (
    <RhShell
      ctx={s.ctx}
      est={est}
      ests={scope.establishments}
      active="surveiller"
      title="À faire"
      watchCount={items.length}
      description="Tout ce qui demande une action, calculé seul depuis les fiches, contrats et planning."
    >
      {/* Audit design D-13 (v0.754) : 2 chiffres par ligne au téléphone au lieu d'un grand cadre par nombre. */}
      <div className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {kpi(String(kpis.inContract), `${accord(kpis.inContract, "salarié")} en contrat`, "contrat")}
        {kpi(`+${kpis.entries} / −${kpis.exits}`, `entrées / sorties en ${month}`, "mouvements")}
        {kpi(kpis.absenteeism ?? "Donnée manquante", "absentéisme du mois (AM, AT)", "absenteisme")}
        {kpi(fmtHours(kpis.plannedWeekMinutes), "planifiées cette semaine", "heures")}
      </div>
      {!items.length && kpis.inContract === 0 ? (
        // Audit « nouveau membre autonome » (21/12/2026) : sans salarié, « Rien à surveiller » laissait croire que tout allait.
        <div className="rounded-tile border border-accent/30 bg-surface p-5" data-watch-start>
          <p className="text-body font-semibold">Aucun salarié en contrat pour l&apos;instant</p>
          <p className="mt-1 text-sm text-muted">
            Ajoutez votre équipe : 8 champs par salarié, il complète le reste lui-même. Les alertes (visites médicales,
            fins de contrat, DPAE…) apparaîtront ici toutes seules.
          </p>
          {hasPermission(s.ctx, "team.manage") && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={`/equipe/nouveau?e=${est.id}`} className={buttonClass("primary")}>
                Ajouter un salarié
              </Link>
              <Link href="/equipe/importer" className={buttonClass("secondary")}>
                Importer un fichier
              </Link>
            </div>
          )}
        </div>
      ) : !items.length ? (
        <p className="rounded-tile border border-border bg-surface p-5 text-sm text-muted" data-watch-empty>
          Rien à surveiller aujourd&apos;hui.
        </p>
      ) : (
        <ul className="space-y-2" data-watch-list>
          {items.map((i) => {
            const voulu = i.href.startsWith("/rh") ? `${i.href}?e=${est.id}` : i.href;
            const href = lienOuvrable(s.ctx, voulu);
            return (
              <li
                key={i.key}
                data-watch={i.key}
                className={cn("flex items-center gap-3 rounded-xl px-4 py-3 text-sm", TONE[i.severity].row)}
              >
                <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", TONE[i.severity].dot)} />
                <span className="min-w-0 flex-1">
                  <b>{i.title}</b> · {i.detail}
                </span>
                {href && (
                  <LienIci
                    href={href}
                    className="shrink-0 rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold hover:bg-surface-2"
                  >
                    {href === voulu ? i.action : "Voir"}
                  </LienIci>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted">
        Une alerte n&apos;empêche rien : vous planifiez librement. Titres de séjour et visites médicales : visibles avec
        l&apos;accès aux données sensibles.
      </p>
    </RhShell>
  );
}
