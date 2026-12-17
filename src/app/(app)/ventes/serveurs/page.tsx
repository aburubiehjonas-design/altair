import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import type { Figure } from "@/lib/finance";
import { getServerProductivity } from "@/lib/services/team/server-productivity";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { formatFigure } from "@/components/finance/figure";
import { ScopeFilter } from "@/components/shell/period-filter";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { setServerLinkAction } from "../actions";

export const metadata: Metadata = { title: "Serveurs et productivité" };

function V({ f }: { f: Figure }) {
  const title = [f.formula, ...f.warnings].join(" · ");
  if (f.value === null)
    return (
      <span className="text-xs text-muted" title={title} data-figure={f.key}>
        Donnée manquante
      </span>
    );
  return (
    <span className="num" title={title} data-figure={f.key}>
      {formatFigure(f)}
    </span>
  );
}

const SOURCE = {
  auto: ["Automatique", "neutral"],
  manual: ["Choisi", "success"],
  ambiguous: ["À choisir", "warning"],
  none: ["Non relié", "warning"],
} as const;

export default async function ServersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("sales.view");
  if (!hasPermission(s.ctx, "team.view")) {
    return (
      <>
        <PageHeader eyebrow="ALTAIR Ventes" title="Serveurs et productivité" />
        <Alert
          tone="warning"
          title="Cette page affiche des données de salariés : elle demande l'accès au module Équipe."
        />
      </>
    );
  }
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const d = await getServerProductivity(s.ctx, scope.establishmentIds, scope.period).catch((e: unknown) => {
    if (e instanceof SalesVolumeError) return e;
    throw e;
  });
  if (d instanceof SalesVolumeError)
    return (
      <>
        <PageHeader eyebrow="ALTAIR Ventes" title="Serveurs et productivité" />
        <div data-sales-volume>
          <Alert tone="warning" title="Période trop volumineuse">
            {d.message}
          </Alert>
        </div>
      </>
    );
  const canManage = hasPermission(s.ctx, "team.manage");
  const estName = Object.fromEntries(scope.establishments.map((e) => [e.id, e.name]));
  const multi = new Set(d.rows.map((r) => r.establishmentId)).size > 1;
  const toFix = d.rows.filter((r) => !r.employeeId && r.source !== "manual").length;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Ventes"
        title="Serveurs et productivité"
        description="Chaque nom de serveur de la caisse est relié à sa fiche salarié, automatiquement quand le prénom ou le nom suffit. Le CA par heure travaillée utilise les heures validées, pointées, sinon le planning publié : aucune saisie en plus. Estimation de gestion, jamais une évaluation individuelle officielle."
        actions={
          <span className="flex flex-wrap items-end gap-2 [&>a]:h-10">
            <Link
              href={`/ventes/analyse?e=${scope.selection}&from=${scope.period.from}&to=${scope.period.to}`}
              className={buttonClass("secondary", "sm")}
            >
              Ventes détaillées
            </Link>
            {hasPermission(s.ctx, "team.view") && (
              <Link href="/ventes/challenges" className={buttonClass("secondary", "sm")} data-challenges-link>
                Challenges
              </Link>
            )}
            <ScopeFilter
              action="/ventes/serveurs"
              establishments={scope.establishments}
              selected={scope.selection}
              from={scope.period.from}
              to={scope.period.to}
            />
          </span>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      {d.isDemo && (
        <div className="mb-4">
          <Badge tone="warning">DÉMO</Badge>
        </div>
      )}
      {d.rows.length === 0 ? (
        <EmptyState title="Aucun nom de serveur dans les ventes de la période">
          Importez un fichier de caisse qui contient la colonne « serveur » : le classement se construit tout seul.
        </EmptyState>
      ) : (
        <>
          {toFix > 0 && (
            <div className="mb-4">
              <Alert tone="warning" title={`${toFix} nom${toFix > 1 ? "s" : ""} de caisse à relier`}>
                Choisissez le salarié une seule fois : ALTAIR s'en souviendra pour tous les prochains imports.
              </Alert>
            </div>
          )}
          <Card data-section="server-ranking">
            <CardTitle hint="Classement par CA HT par heure travaillée ; sans heures connues, le serveur apparaît sans rang.">
              Classement
            </CardTitle>
            <div className="overflow-x-auto">
              <table className={`${tableClass} [&_th.text-right]:text-right`}>
                <thead>
                  <tr>
                    <th>Rang</th>
                    <th>Serveur (caisse)</th>
                    <th>Salarié</th>
                    <th className="text-right">CA HT</th>
                    <th className="text-right">Tickets</th>
                    <th className="text-right">Ticket moyen TTC</th>
                    <th className="text-right">Heures</th>
                    <th className="text-right">CA HT / heure</th>
                    <th className="text-right">Tickets / heure</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => {
                    const [label, tone] = SOURCE[r.source];
                    const hours =
                      r.minutes.value === null
                        ? null
                        : `${Math.floor(Number(r.minutes.value) / 60)} h ${String(Number(r.minutes.value) % 60).padStart(2, "0")}`;
                    return (
                      <tr key={`${r.establishmentId}|${r.serverKey}`} data-server={r.serverKey}>
                        <td className="num">{r.rank || "—"}</td>
                        <td>
                          {r.serverLabel}
                          {multi && <span className="block text-xs text-muted">{estName[r.establishmentId]}</span>}
                        </td>
                        <td>
                          <span className="mr-1">
                            {r.employeeName ?? (r.source === "manual" ? "Pas un salarié" : "—")}
                          </span>
                          <Badge tone={tone}>{label}</Badge>
                          {canManage && (
                            <ActionForm
                              action={setServerLinkAction}
                              hidden={{ establishmentId: r.establishmentId, serverLabel: r.serverLabel }}
                              submit="Enregistrer"
                              pending="…"
                              className="mt-1.5 flex flex-wrap items-center gap-1.5 space-y-0"
                              buttonClass="h-8 rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                            >
                              <Select
                                name="employeeId"
                                aria-label={`Salarié pour ${r.serverLabel}`}
                                defaultValue={r.source === "manual" ? (r.employeeId ?? "aucun") : "auto"}
                                className="h-8 w-auto min-w-36 max-w-52 text-xs"
                              >
                                <option value="auto">
                                  Automatique{r.source === "auto" && r.employeeName ? ` (${r.employeeName})` : ""}
                                </option>
                                {d.employees
                                  .filter((e) => e.establishmentId === r.establishmentId)
                                  .map((e) => (
                                    <option key={e.id} value={e.id}>
                                      {e.firstName} {e.lastName}
                                      {r.candidates.includes(e.id) ? " ★" : ""}
                                    </option>
                                  ))}
                                <option value="aucun">Pas un salarié</option>
                              </Select>
                            </ActionForm>
                          )}
                        </td>
                        <td className="text-right">
                          <V f={r.ht} />
                        </td>
                        <td className="text-right">
                          <V f={r.tickets} />
                        </td>
                        <td className="text-right">
                          <V f={r.averageTicketTtc} />
                        </td>
                        <td className="text-right">
                          {hours ? (
                            <span className="num" title={[r.minutes.formula, ...r.minutes.warnings].join(" · ")}>
                              {hours}
                            </span>
                          ) : (
                            <V f={r.minutes} />
                          )}
                        </td>
                        <td className="text-right font-medium">
                          <V f={r.htPerHour} />
                        </td>
                        <td className="text-right">
                          <V f={r.ticketsPerHour} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-muted">
              ★ salarié dont le nom correspond. Un ticket partagé compte pour chaque serveur. Les heures sont celles du
              salarié dans le même établissement sur la période.
            </p>
          </Card>
        </>
      )}
    </>
  );
}
