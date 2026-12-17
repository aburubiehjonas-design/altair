import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { DATE_STATE_LABEL, DPAE_STATE_LABEL, HR_REMINDER_DAYS, type DateState } from "@/lib/compliance/rules";
import { contractKindLabel } from "@/lib/team/hr";
import { hrComplianceRows } from "@/lib/services/compliance/compliance";
import { todayParis } from "@/lib/web/scope";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Suivi RH de conformité" };
const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const TONE: Record<DateState, "danger" | "warning" | "neutral" | "success"> = {
  depassee: "danger",
  proche: "warning",
  a_venir: "neutral",
  non_saisie: "neutral",
};

export default async function ConformiteRhPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // compliance.view est vérifié par le layout ; les données RH exigent team.view ET team.sensitive (ADR-095).
  const s = await requirePage("team.sensitive");
  const canView = hasPermission(s.ctx, "team.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: true });
  const data = canView ? await hrComplianceRows(s.ctx, scope.establishmentIds, todayParis()) : { rows: [] };
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Suivi RH"
        description="Titre de travail, prochaine visite médicale et DPAE, d'après les dates saisies dans les fiches salariés."
        actions={
          scope.establishments.length > 1 ? (
            <form method="get" className="flex items-end gap-2">
              <div>
                <label htmlFor="r-e" className="mb-1.5 block text-meta font-medium text-fg">
                  Établissement
                </label>
                <Select id="r-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                  <option value="all">Tous les établissements</option>
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <SubmitOnChange />
              <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
            </form>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Alert tone="info" title="États calculés à partir des dates saisies dans ALTAIR.">
          Aucun délai légal n&apos;est indiqué tant que l&apos;obligation n&apos;est pas validée par un professionnel.
          Le rappel « proche » ({HR_REMINDER_DAYS} jours) est un rappel ALTAIR, pas un délai légal.
        </Alert>
      </div>
      {!data.rows.length ? (
        <EmptyState title="Aucun salarié sous contrat en cours ou à venir" />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className={tableClass}>
            <thead>
              <tr>
                <th>Salarié</th>
                <th>Titre de travail (date saisie)</th>
                <th>Prochaine visite (date saisie)</th>
                <th>Dernière visite</th>
                <th>DPAE (contrat initial)</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.employee.id}>
                  <td>
                    <Link href={`/equipe/${r.employee.id}`} className="font-medium hover:text-accent">
                      {r.employee.name}
                    </Link>
                    {scope.selection === "all" && <p className="text-xs text-muted">{r.employee.establishmentName}</p>}
                  </td>
                  <td className="text-xs">
                    {r.workPermit ? (
                      <>
                        {r.workPermit.type ?? "Type non saisi"} · {day(r.workPermit.expiry)}
                        <br />
                        <Badge tone={TONE[r.workPermit.state]}>{DATE_STATE_LABEL[r.workPermit.state]}</Badge>
                      </>
                    ) : (
                      <span className="text-muted">Aucun titre saisi</span>
                    )}
                  </td>
                  <td className="text-xs">
                    {day(r.medical.nextDue)}
                    <br />
                    <Badge tone={TONE[r.medical.state]}>{DATE_STATE_LABEL[r.medical.state]}</Badge>
                  </td>
                  <td className="text-xs">{day(r.medical.lastVisit)}</td>
                  <td className="text-xs">
                    {r.dpae.map((d) => (
                      <p key={d.contractId} className="mb-1">
                        {contractKindLabel(d.kind)} du {day(d.startDate)} :{" "}
                        <Badge
                          tone={
                            d.state === "enregistree"
                              ? "success"
                              : d.state === "non_enregistree_contrat_commence"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {DPAE_STATE_LABEL[d.state]}
                        </Badge>
                        {d.declaredOn && <> le {day(d.declaredOn)}</>}
                        {d.reference && <> · n° {d.reference}</>}
                        {d.state === "non_enregistree_contrat_commence" && (
                          <>
                            {" "}
                            ·{" "}
                            <Link
                              href={`/equipe/${r.employee.id}?onglet=contrats`}
                              className="font-semibold text-accent underline-offset-2 hover:underline"
                            >
                              enregistrer
                            </Link>
                          </>
                        )}
                      </p>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
