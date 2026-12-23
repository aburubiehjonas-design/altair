import { PhoneTable } from "@/components/ui/phone-table";
import { pluriel } from "@/lib/format/pluriel";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { SNAPSHOT_KEYS, SNAPSHOT_LABELS, monthLabel, periodCloseOverview } from "@/lib/services/finance/period-close";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { closePeriodAction, reopenPeriodAction } from "./actions";

export const metadata: Metadata = { title: "Clôtures" };

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const signed = (v: string | null) => (v === null ? "—" : `${v.startsWith("-") ? "" : "+"}${formatEUR(Money.of(v))}`);

/** Clôture mensuelle (FIN-004) : mois figés, écritures refusées dans un mois clos, écart avec le calcul du jour toujours visible. */
export default async function PeriodClosesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const o = await periodCloseOverview(s.ctx, scope.establishmentIds, parisToday());
  const name = (id: string) => scope.establishments.find((e) => e.id === id)?.name ?? "Établissement";
  const drifting = o.closed.filter((c) => c.changed);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Clôtures"
        description="Clôturer un mois fige ses chiffres (chiffre d'affaires, coût des marchandises, masse salariale, charges, résultat estimé). Ensuite, aucune facture, charge, vente, inventaire, shift, absence ou contrat ne peut être saisi ou modifié dans ce mois sans le rouvrir avec un motif. Tout est inscrit au journal d'audit. Ce sont des chiffres de gestion estimés : la comptabilité officielle reste celle de Pennylane."
      />
      {drifting.length > 0 && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`${pluriel(drifting.length, "mois clôturé")} dont le calcul du jour diffère des chiffres figés`}
          >
            <p className="mb-1 text-xs">
              Depuis la version 0.187, la masse salariale estimée comprend aussi les majorations d&apos;heures, les
              primes, la provision de congés payés (10 %) et les cotisations sur les repas, et les biens du registre des
              immobilisations sont amortis sur leur durée d&apos;usage au lieu d&apos;être comptés en charge le jour de
              l&apos;achat : un mois clôturé avant cette version affiche donc un écart de masse salariale d&apos;au
              moins 10 % (et, sur toute la durée d&apos;usage d&apos;un bien du registre, un écart de charges : dotation
              mensuelle, facture d&apos;achat retirée le mois de l&apos;achat), qui vient du changement de méthode de
              calcul et non de nouvelles données.
            </p>
            <p className="text-xs">
              Des données ont aussi pu arriver après la clôture (Pennylane, caisse ou réglage modifié). Les chiffres
              figés restent ceux communiqués ; l&apos;écart est détaillé ci-dessous. Rouvrez puis clôturez à nouveau le
              mois pour figer les nouveaux chiffres (l&apos;écart sera inscrit au journal).
            </p>
          </Alert>
        </div>
      )}

      <Card data-section="closed-periods">
        <CardTitle hint="Les 12 derniers mois. « Calcul du jour » : le même mois recalculé maintenant.">
          Mois clôturés ({o.closed.length})
        </CardTitle>
        {o.closed.length === 0 ? (
          <EmptyState title="Aucun mois clôturé pour l'instant." />
        ) : (
          <div className="space-y-4">
            {o.closed.map((c) => (
              <div
                key={`${c.establishmentId}:${c.month}`}
                className="rounded-xl border border-border p-3"
                data-closed-month={c.month}
              >
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{monthLabel(c.month)}</span>
                  <span className="text-sm text-muted">{name(c.establishmentId)}</span>
                  {c.changed ? (
                    <Badge tone="warning">Écart depuis la clôture</Badge>
                  ) : (
                    <Badge tone="success">Inchangé</Badge>
                  )}
                  <span className="text-xs text-muted">
                    Clôturé par {c.closedBy ?? "Compte supprimé"} le{" "}
                    {c.closedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                    {c.note ? ` · ${c.note}` : ""}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Chiffre</th>
                        <th scope="col" className="text-right">
                          Figé à la clôture
                        </th>
                        <th scope="col" className="text-right">
                          Calcul du jour
                        </th>
                        <th scope="col" className="text-right">
                          Écart
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {SNAPSHOT_KEYS.map((k) => (
                        <tr key={k}>
                          <td>{SNAPSHOT_LABELS[k]}</td>
                          <td className="num text-right">{eur(c.snapshot[k])}</td>
                          <td className="num text-right">{eur(c.current[k])}</td>
                          <td className="num text-right">{signed(c.drift[k])}</td>
                        </tr>
                      ))}
                    </tbody>
                  </PhoneTable>
                </div>
                {canEdit && (
                  <ActionForm
                    action={reopenPeriodAction}
                    hidden={{ establishmentId: c.establishmentId, month: c.month }}
                    submit="Rouvrir le mois"
                    pending="…"
                    buttonClass={buttonClass("secondary", "sm")}
                    className="mt-3 flex flex-wrap items-end gap-2 space-y-0"
                  >
                    <label className="block min-w-[16rem] flex-1 text-xs">
                      Motif de la réouverture (obligatoire, inscrit au journal)
                      <Input
                        name="reason"
                        required
                        minLength={5}
                        maxLength={500}
                        placeholder="Ex. facture fournisseur de septembre reçue en décembre"
                      />
                    </label>
                  </ActionForm>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-6" data-section="open-periods">
        <CardTitle hint="Mois terminés pas encore clôturés. La clôture recalcule le mois et fige ses chiffres.">
          Mois à clôturer ({o.open.length})
        </CardTitle>
        {o.open.length === 0 ? (
          <p className="text-sm text-muted">Tous les mois terminés sont clôturés.</p>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th scope="col">Mois</th>
                  <th scope="col">Établissement</th>
                  {canEdit && (
                    <th scope="col">
                      <span className="sr-only">Clôturer</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {o.open.map((m) => (
                  <tr key={`${m.establishmentId}:${m.month}`} data-open-month={m.month}>
                    <td>{monthLabel(m.month)}</td>
                    <td>{name(m.establishmentId)}</td>
                    {canEdit && (
                      <td>
                        <ActionForm
                          action={closePeriodAction}
                          hidden={{ establishmentId: m.establishmentId, month: m.month }}
                          submit="Clôturer"
                          pending="…"
                          buttonClass={buttonClass("secondary", "sm")}
                          confirm={`Clôturer ${monthLabel(m.month)} ? Plus aucune écriture de ce mois ne sera possible sans le rouvrir avec un motif.`}
                        />
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
        )}
      </Card>
    </>
  );
}
