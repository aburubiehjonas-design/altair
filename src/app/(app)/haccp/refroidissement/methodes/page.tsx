import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { listCoolingMethods } from "@/lib/services/haccp/haccp-cooling";
import { listEquipment } from "@/lib/services/haccp/haccp";
import { COOLING_METHODS, coolingMethodLabel, formatMinutes } from "@/lib/haccp/cooling";
import { kgText, degText } from "@/lib/haccp/cooling-text";
import { Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { ArchiveMethod, MethodForm } from "../cooling-forms";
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
    ? await Promise.all([listCoolingMethods(s.ctx, est.id, { includeArchived: true }), listEquipment(s.ctx, [est.id])])
    : [[], []];
  const cells = equipment.filter((e) => e.kind === "cellule").map((e) => ({ id: e.id, name: e.name }));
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
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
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
          <Card className="min-w-0 xl:self-start">
            <CardTitle hint={`${pluriel(methods.filter((m) => !m.method.archivedAt).length, "active")}`}>
              Méthodes de {est.name}
            </CardTitle>
            {!methods.length ? (
              <p className="text-sm text-muted">
                Aucune méthode réglée&nbsp;: l&apos;équipe choisit pour l&apos;instant entre cellule, bain glacé et
                paliers, avec la règle de base (moins de 10&nbsp;°C en 2&nbsp;h).
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {methods.map(({ method: m, equipmentName }) => (
                  <li key={m.id} className={`py-3 ${m.archivedAt ? "ligne-annulee" : ""}`} data-cooling-method={m.name}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-medium">
                        {m.name} {m.archivedAt && <Badge>Retirée</Badge>}
                        <span className="block text-xs font-normal text-muted">
                          {[
                            coolingMethodLabel(m.method),
                            equipmentName,
                            m.maxQuantityKg ? `${kgText(m.maxQuantityKg)} kg max.` : null,
                            m.container,
                            `< ${degText(m.targetTemp)} °C en ${formatMinutes(m.maxMinutes)}`,
                            m.checkEveryMinutes
                              ? `mesure toutes les ${formatMinutes(m.checkEveryMinutes)}`
                              : "sans rappel",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        {m.steps && (
                          <span className="block text-xs text-muted">
                            Étapes&nbsp;: {m.steps.split("\n").filter(Boolean).join(" → ")}
                          </span>
                        )}
                      </p>
                      <ArchiveMethod id={m.id} archived={!!m.archivedAt} />
                    </div>
                    {!m.archivedAt && (
                      <details className="mt-2">
                        <summary className="relative cursor-pointer text-xs text-accent">
                          Modifier<span className="sr-only"> {m.name}</span>
                        </summary>
                        <div className="mt-2">
                          <MethodForm
                            establishmentId={est.id}
                            kinds={COOLING_METHODS}
                            equipment={cells}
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
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
