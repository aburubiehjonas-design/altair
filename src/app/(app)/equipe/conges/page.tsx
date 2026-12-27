import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getLeaveSettings, leaveCounters, type ContractFilter } from "@/lib/services/team/leave";
import { isNegative } from "@/lib/team/leave";
import { Alert, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { FILTERS, fr } from "./conges-commun";
import { FiltresConges } from "./conges-filtres";
import { ReglagesConges } from "./conges-reglages";
import { TableauConges } from "./conges-tableau";

export const metadata: Metadata = { title: "Compteurs de congés payés" };

export default async function LeaveCountersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const scope = await loadScope(s.ctx, sp);
  const filter = (FILTERS.find((f) => f.code === one("c"))?.code ?? "en_cours") as ContractFilter;
  const q = one("q").slice(0, 80);
  const today = todayParis();
  const rows = await leaveCounters(s.ctx, { establishmentIds: scope.establishmentIds, filter, search: q, today });
  const canManage = hasPermission(s.ctx, "team.manage");
  const settingsEst =
    scope.selection !== "all"
      ? scope.establishments.find((e) => e.id === scope.selection)
      : scope.establishments.length === 1
        ? scope.establishments[0]
        : undefined;
  const settings = settingsEst ? await getLeaveSettings(s.ctx, settingsEst.id) : null;
  const first = rows.find((r) => r.cp.eligible)?.cp;
  const negatives = rows.filter((r) => isNegative(r.cp.total)).length;
  const negativeRest = rows.filter((r) => r.rc.shown && r.rc.balanceMin < 0).length;
  const toConfirm = rows.filter((r) => r.cp.eligible && r.cp.toConfirm).length;
  const exportHref = `/equipe/conges/export?${new URLSearchParams({ e: scope.selection, c: filter, ...(q ? { q } : {}) })}`;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Compteurs de congés payés"
        description={
          <>
            Compteurs au {fr(today)}. Période d&apos;acquisition du 1er juin N au 31 mai N+1
            {first ? (
              <>
                {" "}
                (actuelle : du {fr(first.periodStart)} au {fr(first.periodEnd)}, mois crédités jusqu&apos;au{" "}
                {first.countedThrough ? fr(first.countedThrough) : "—"})
              </>
            ) : null}
            . Tout est calculé seul à partir des contrats, du planning et des demandes acceptées.
          </>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/equipe/demandes" className={buttonClass("secondary", "sm") + " h-9"}>
              Demandes d&apos;absence
            </Link>
            <a href={exportHref} className={buttonClass("secondary", "sm") + " h-9"} data-leave-export>
              Exporter (CSV)
            </a>
          </div>
        }
      />
      <FiltresConges scope={scope} filter={filter} q={q} />
      {negatives > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(negatives, "salarié")} avec un solde négatif`}>
            Plus de jours pris que de jours acquis : à régulariser avec le cabinet de paie (en rouge ci-dessous).
          </Alert>
        </div>
      )}
      {/* Le repos compensateur se compte en heures : il avait la phrase des jours de congés (C12-168). */}
      {negativeRest > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(negativeRest, "salarié")} avec un repos compensateur négatif`}>
            Plus d&apos;heures de repos prises que gagnées : à régulariser avec le cabinet de paie (en rouge
            ci-dessous).
          </Alert>
        </div>
      )}
      {toConfirm > 0 && (
        <div className="mb-4">
          <Alert tone="warning" title={`${pluriel(toConfirm, "solde")} N-1 à confirmer`}>
            Plus d&apos;une année de reliquat : les congés pris avant l&apos;arrivée dans ALTAIR manquent sans doute.
            Ouvrez le détail du salarié pour reprendre les soldes de son dernier bulletin.
          </Alert>
        </div>
      )}
      {!rows.length ? (
        <EmptyState title="Aucun salarié">
          Aucun salarié ne correspond à ces filtres. Les compteurs apparaissent dès qu&apos;un contrat est enregistré
          sur la fiche.
        </EmptyState>
      ) : (
        <TableauConges rows={rows} />
      )}
      {canManage && <ReglagesConges settingsEst={settingsEst} settings={settings} />}
    </>
  );
}
