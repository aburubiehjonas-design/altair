import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { deLieu } from "@/lib/format/lieu";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listCoolingMethods } from "@/lib/services/haccp/haccp-cooling";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { COOLING_METHODS, coolingMethodLabel, formatMinutes } from "@/lib/haccp/cooling";
import { kgText, degText } from "@/lib/haccp/cooling-text";
import { PhoneFold } from "@/components/ui/phone-fold";
import { Badge, buttonClass, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ArchiveMethod, MethodForm } from "../method-forms";
import { cellulesAuChoix } from "@/lib/haccp/cooling";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Méthodes de refroidissement" };

/** Réglages (haccp.manage) : méthodes de l'établissement, équipement, volume conseillé, seuils (jamais au-delà de la règle), rappel, étapes. */
export default async function CoolingMethodsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("haccp.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const [methods, equipment] = est
    ? await Promise.all([
        listCoolingMethods(s.ctx, est.id, { includeArchived: true }),
        listEquipment(s.ctx, [est.id], { includeArchived: true }),
      ])
    : [[], []];
  const cells = cellulesAuChoix(equipment);
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR HACCP · Refroidissement rapide"
        title="Méthodes et volumes"
        description="Réglez le refroidissement selon votre matériel : cellule, bain glacé, paliers. Vous pouvez être plus strict que la règle (moins de 10 °C en 2 h), jamais moins."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <EstablishmentPicker
              action="/haccp/refroidissement/methodes"
              establishments={scope.establishments}
              selected={est?.id ?? ""}
            />
            {est && (
              <Link
                href={`/haccp/refroidissement?e=${est.id}`}
                className="inline-flex h-10 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              >
                Retour au refroidissement
              </Link>
            )}
          </div>
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Card className="min-w-0 xl:self-start">
            <CardTitle hint={`${pluriel(methods.filter((m) => !m.method.archivedAt).length, "active")}`}>
              Méthodes {deLieu(est.name)}
            </CardTitle>
            {!methods.length ? (
              <p className="text-sm text-muted">
                Aucune méthode réglée&nbsp;: l&apos;équipe choisit pour l&apos;instant entre cellule, bain glacé et
                paliers, avec la règle de base (moins de 10&nbsp;°C en 2&nbsp;h).
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {methods.map(({ method: m }) => (
                  <li
                    key={m.id}
                    className={`py-4 ${m.archivedAt ? "ligne-annulee rounded-btn px-3" : "first:pt-0 last:pb-0"}`}
                    data-cooling-method={m.name}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-body font-semibold text-fg">{m.name}</h3>
                      <Badge tone={m.archivedAt ? "neutral" : "accent"}>
                        {m.archivedAt ? "Retirée" : coolingMethodLabel(m.method)}
                      </Badge>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                      {(
                        [
                          ["À atteindre", `< ${degText(m.targetTemp)} °C en ${formatMinutes(m.maxMinutes)}`],
                          [
                            "Mesure",
                            m.checkEveryMinutes ? `toutes les ${formatMinutes(m.checkEveryMinutes)}` : "sans rappel",
                          ],
                          ["Quantité", m.maxQuantityKg ? `${kgText(m.maxQuantityKg)} kg max.` : null],
                          ["Contenant", m.container],
                          [
                            "Équipement",
                            cellulesAuChoix(equipment, m.equipmentId).find((e) => e.id === m.equipmentId)?.name,
                          ],
                          ["Type", m.archivedAt ? coolingMethodLabel(m.method) : null],
                        ] as const
                      ).map(([k, v]) =>
                        v ? (
                          <div key={k} className="min-w-0">
                            <dt className="text-xs text-muted">{k}</dt>
                            <dd className="break-words text-fg">{v}</dd>
                          </div>
                        ) : null,
                      )}
                    </dl>
                    {m.steps && (
                      <div className="mt-2 text-sm">
                        <p className="text-xs text-muted">Étapes</p>
                        <ol className="list-decimal pl-5">
                          {m.steps
                            .split("\n")
                            .filter(Boolean)
                            .map((x, i) => (
                              <li key={i}>{x}</li>
                            ))}
                        </ol>
                      </div>
                    )}
                    <div className="mt-3 flex flex-wrap items-start gap-2">
                      {!m.archivedAt && (
                        <details className="open:basis-full">
                          <summary
                            aria-label={`Modifier ${m.name}`}
                            className={`${buttonClass("secondary", "sm")} w-fit cursor-pointer list-none`}
                          >
                            Modifier
                          </summary>
                          <DansLeVolet>
                            <div className="mt-3">
                              <MethodForm
                                establishmentId={est.id}
                                kinds={COOLING_METHODS}
                                equipment={cellulesAuChoix(equipment, m.equipmentId)}
                                initial={{
                                  id: m.id,
                                  name: m.name,
                                  method: m.method,
                                  equipmentId: m.equipmentId,
                                  maxQuantityKg: m.maxQuantityKg,
                                  container: m.container,
                                  targetTemp: m.targetTemp,
                                  maxMinutes: m.maxMinutes,
                                  checkEveryMinutes: m.checkEveryMinutes,
                                  steps: m.steps,
                                  archived: false,
                                }}
                              />
                            </div>
                          </DansLeVolet>
                        </details>
                      )}
                      <ArchiveMethod id={m.id} archived={!!m.archivedAt} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <PhoneFold label="Ajouter une méthode" open={!methods.length} className="xl:self-start">
            <Card className="min-w-0 xl:self-start">
              <CardTitle>Ajouter une méthode</CardTitle>
              <MethodForm establishmentId={est.id} kinds={COOLING_METHODS} equipment={cells} />
              {!cells.length && (
                <p className="mt-3 text-xs text-muted">
                  Pour relier une cellule, ajoutez-la dans{" "}
                  <Link href={`/haccp/equipements?e=${est.id}`} className="underline underline-offset-2">
                    Équipements
                  </Link>{" "}
                  (type «&nbsp;Cellule de refroidissement&nbsp;»).
                </p>
              )}
            </Card>
          </PhoneFold>
        </div>
      )}
    </>
  );
}
