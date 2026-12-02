import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { CATEGORY_TARGETS, SPREAD_MONTHS, spreadLabel } from "@/lib/pennylane/categories";
import { pennylaneCategoriesOverview } from "@/lib/services/pennylane-categories";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, Select, buttonClass, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { setCategorySpreadAction, setCategoryTargetAction } from "./actions";

export const metadata: Metadata = { title: "Catégories Pennylane" };

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const targetLabel = (code: string | null) => (code ? CATEGORY_TARGETS.find((t) => t.code === code)?.label ?? code : "À ranger");

export default async function PennylaneCategoriesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const o = await pennylaneCategoriesOverview(s.ctx, scope.establishmentIds, parisToday());
  const toSort = o.rows.filter((r) => !r.uncategorized && r.target === null);

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Catégories Pennylane"
        description="Les factures et opérations lues dans Pennylane arrivent avec leurs catégories (Food, Beverage, Loyers, Énergie…). ALTAIR les range tout seul dans ses postes (achats alimentaires, boissons, loyer, énergie…) pour le résultat et le bénéfice. Vous ne changez une correspondance qu'en secours. Rien n'est jamais modifié dans Pennylane." />
      {!o.connected ? (
        <EmptyState title="Pennylane n'est pas encore relié" action={<Link href="/connect/comptes" className={buttonClass("primary", "sm")}>Relier Pennylane</Link>}>
          Une fois Pennylane relié (lecture seule), les catégories de vos factures fournisseurs et de vos opérations bancaires apparaissent ici, déjà rangées.
        </EmptyState>
      ) : (
        <>
          {(o.unsorted.length > 0 || toSort.length > 0) && (
            <div className="mb-4">
              <Alert tone="warning" title={`${o.unsorted.length} facture(s) non comptée(s) dans le résultat : ${formatEUR(Money.of(o.unsortedHt))} HT sur 12 mois`}>
                <p className="text-xs">Factures « Non catégorisé » ou dont la catégorie n&apos;a pas encore de poste ALTAIR. Catégorisez-les dans Pennylane (elles seront relues à la prochaine synchronisation) ou rangez la catégorie ci-dessous. Tant que ce n&apos;est pas fait, le bénéfice est surestimé d&apos;autant.</p>
              </Alert>
            </div>
          )}
          {o.notRead > 0 && <p className="mb-4 text-xs text-muted">{o.notRead} facture(s) dont les catégories ne sont pas encore lues : elles le seront aux prochaines synchronisations.</p>}

          <Card data-section="pennylane-categories">
            <CardTitle hint={`Montants HT des factures fournisseurs et montants des opérations bancaires depuis le ${frDate(o.since)}. « Automatique » : rangée d'après le nom de la catégorie.`}>Correspondance des catégories</CardTitle>
            {o.rows.length === 0 ? <p className="text-sm text-muted">Aucune catégorie lue pour l&apos;instant.</p> : (
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Catégorie Pennylane</th><th className="text-right">Factures (HT)</th><th className="text-right">Opérations bancaires</th><th>Poste ALTAIR</th><th>Étalement</th>{canEdit && <th><span className="sr-only">Modifier</span></th>}</tr></thead>
                  <tbody>
                    {o.rows.map((r) => (
                      <tr key={r.key} data-category={r.key}>
                        <td>{r.label}</td>
                        <td className="num text-right">{r.invoices ? <>{formatEUR(Money.of(r.invoicesHt))}<span className="block text-[11px] text-muted">{r.invoices} facture(s)</span></> : "—"}</td>
                        <td className="num text-right">{r.transactions ? <>{formatEUR(Money.of(r.transactionsAmount))}<span className="block text-[11px] text-muted">{r.transactions} opération(s)</span></> : "—"}</td>
                        <td>
                          {r.uncategorized ? <Badge tone="warning">Non catégorisé : à catégoriser dans Pennylane</Badge>
                            : r.target === null ? <Badge tone="warning">À ranger</Badge>
                              : <>{targetLabel(r.target)} <Badge tone={r.origin === "manual" ? "info" : "neutral"}>{r.origin === "manual" ? "choisi" : "automatique"}</Badge></>}
                        </td>
                        <td>
                          {canEdit && !r.uncategorized && r.target !== null && r.target !== "food" && r.target !== "beverage" && r.target !== "payroll" && r.target !== "ignore" ? (
                            <ActionForm action={setCategorySpreadAction} hidden={{ label: r.label }} submit="OK" className="flex items-center gap-2 space-y-0" buttonClass="h-8 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs">
                              <Select name="months" aria-label={`Étalement des factures ${r.label}`} defaultValue={String(r.spread)} className="h-8 text-xs">
                                {SPREAD_MONTHS.map((m) => <option key={m} value={m}>{spreadLabel(m)}</option>)}
                              </Select>
                            </ActionForm>
                          ) : <span className="text-xs text-muted">{r.spread > 1 ? spreadLabel(r.spread) : "—"}</span>}
                        </td>
                        {canEdit && (
                          <td>
                            {!r.uncategorized && (
                              <ActionForm action={setCategoryTargetAction} hidden={{ label: r.label }} submit="OK" className="flex items-center gap-2 space-y-0" buttonClass="h-8 rounded-[10px] border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs">
                                <Select name="target" aria-label={`Poste ALTAIR pour ${r.label}`} defaultValue={r.origin === "manual" ? (r.target ?? "none") : "auto"} className="h-8 text-xs">
                                  <option value="auto">Automatique{r.suggested ? ` (${targetLabel(r.suggested)})` : " (aucun poste trouvé)"}</option>
                                  {CATEGORY_TARGETS.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                                  <option value="none">À ranger plus tard</option>
                                </Select>
                              </ActionForm>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {o.unsorted.length > 0 && (
            <Card className="mt-6" data-section="pennylane-unsorted">
              <CardTitle hint="À catégoriser dans Pennylane : ALTAIR les relit à chaque synchronisation.">Factures non comptées</CardTitle>
              <div className="overflow-x-auto">
                <table className={tableClass}>
                  <thead><tr><th>Date</th><th>Fournisseur</th><th>N°</th><th className="text-right">HT non compté</th><th>Motif</th></tr></thead>
                  <tbody>
                    {o.unsorted.map((u) => (
                      <tr key={u.id}><td>{frDate(u.date)}</td><td>{u.supplier ?? "—"}</td><td>{u.number ?? "—"}</td><td className="num text-right">{u.amountHt ? formatEUR(Money.of(u.amountHt)) : "Donnée manquante"}</td><td className="text-xs">{u.reason}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <section className="mt-6" aria-label="Comment c'est compté">
            <Alert tone="info" title="Comment ces factures entrent dans le résultat">
              <ul className="list-disc space-y-1 pl-4 text-xs">
                <li>Achats alimentaires et boissons : au jour de la facture, sauf si l&apos;établissement a déjà ses factures d&apos;achat ou ses inventaires dans ALTAIR (jamais deux fois).</li>
                <li>Loyer, énergie, assurances, logiciels, honoraires, marketing… : répartis sur le mois de la facture ; ils remplacent une charge saisie à la main pour le même poste et la même période (la saisie reste en secours).</li>
                <li>Personnel (« rh ») : affiché ici mais non ajouté, la masse salariale vient du planning, des pointages et des contrats.</li>
                <li>Les opérations bancaires servent à voir les entrées et sorties par catégorie ; elles ne s&apos;ajoutent pas au résultat (les factures y sont déjà).</li>
              </ul>
            </Alert>
          </section>
        </>
      )}
    </>
  );
}
