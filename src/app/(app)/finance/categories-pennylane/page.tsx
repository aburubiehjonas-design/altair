import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { Money, formatEUR } from "@/lib/finance";
import { CATEGORY_TARGETS, SPREAD_MONTHS, spreadLabel } from "@/lib/pennylane/categories";
import { pennylaneCategoriesOverview } from "@/lib/services/finance/pennylane-categories";
import { pennylaneMatchReview } from "@/lib/services/finance/pennylane-matches";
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
import { ActionForm } from "@/components/ui/action-form";
import { loadScope } from "../../scope-data";
import { decideMatchAction, setCategorySpreadAction, setCategoryTargetAction, undoMatchAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Catégories Pennylane" };

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const targetLabel = (code: string | null) =>
  code ? (CATEGORY_TARGETS.find((t) => t.code === code)?.label ?? code) : "À ranger";

export default async function PennylaneCategoriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const canClassify = canEdit && (await coversAllEstablishments(s.ctx));
  const [o, review] = await Promise.all([
    pennylaneCategoriesOverview(s.ctx, scope.establishmentIds, parisToday()),
    pennylaneMatchReview(s.ctx, scope.establishmentIds, parisToday()),
  ]);
  const toSort = o.rows.filter((r) => !r.uncategorized && r.target === null);

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Catégories Pennylane"
        description="Dans Pennylane, chaque facture a une catégorie. ALTAIR la range tout seul au bon endroit : achats alimentaires, boissons, loyer, énergie… Changez un choix seulement s'il est faux. Rien n'est jamais modifié dans Pennylane."
      />
      {!o.connected ? (
        <EmptyState
          title="Pennylane n'est pas encore relié"
          action={
            <LienIci href="/administration/connexions" className={buttonClass("primary", "sm")}>
              Relier Pennylane
            </LienIci>
          }
        >
          Une fois Pennylane relié (lecture seule), les catégories de vos factures fournisseurs et de vos opérations
          bancaires apparaissent ici, déjà rangées.
        </EmptyState>
      ) : (
        <>
          {(o.unsorted.length > 0 || toSort.length > 0) && (
            <div className="mb-4">
              <Alert
                tone="warning"
                title={`${pluriel(o.unsorted.length, "facture non comptée", "factures non comptées")} dans le résultat : ${formatEUR(Money.of(o.unsortedHt))} HT sur 12 mois`}
              >
                <p className="text-xs">
                  Factures « Non catégorisé » ou dont la catégorie n&apos;a pas encore de poste ALTAIR. Catégorisez-les
                  dans Pennylane (elles seront relues à la prochaine lecture) ou rangez la catégorie ci-dessous. Tant
                  que ce n&apos;est pas fait, le bénéfice est surestimé d&apos;autant.
                </p>
              </Alert>
            </div>
          )}
          {o.notRead > 0 && (
            <p className="mb-4 text-xs text-muted">
              {pluriel(o.notRead, "facture")} dont les catégories ne sont pas encore lues : elles le seront aux
              prochaines lectures.
            </p>
          )}

          <Card data-section="pennylane-categories">
            <CardTitle
              hint={`Montants HT des factures fournisseurs et montants des opérations bancaires depuis le ${frDate(o.since)}. « Automatique » : rangée d'après le nom de la catégorie.`}
            >
              Correspondance des catégories
            </CardTitle>
            {o.rows.length === 0 ? (
              <p className="text-sm text-muted">Aucune catégorie lue pour l&apos;instant.</p>
            ) : (
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Catégorie Pennylane</th>
                      <th className="text-right">Factures (HT)</th>
                      <th className="text-right">Opérations bancaires</th>
                      <th>Poste ALTAIR</th>
                      <th>Étalement</th>
                      {canClassify && (
                        <th>
                          <span className="sr-only">Modifier</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {o.rows.map((r) => (
                      <tr key={r.key} data-category={r.key}>
                        <td>{r.label}</td>
                        <td className="num text-right">
                          {r.invoices ? (
                            <>
                              {formatEUR(Money.of(r.invoicesHt))}
                              <span className="block text-xs text-muted">{pluriel(r.invoices, "facture")}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="num text-right">
                          {r.transactions ? (
                            <>
                              {formatEUR(Money.of(r.transactionsAmount))}
                              <span className="block text-xs text-muted">{pluriel(r.transactions, "opération")}</span>
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          {r.uncategorized ? (
                            <Badge tone="warning">Non catégorisé : à catégoriser dans Pennylane</Badge>
                          ) : r.target === null ? (
                            <Badge tone="warning">À ranger</Badge>
                          ) : (
                            <>
                              {targetLabel(r.target)}{" "}
                              <Badge tone={r.origin === "manual" ? "info" : "neutral"}>
                                {r.origin === "manual" ? "choisi" : "automatique"}
                              </Badge>
                            </>
                          )}
                        </td>
                        <td>
                          {canClassify &&
                          !r.uncategorized &&
                          r.target !== null &&
                          r.target !== "food" &&
                          r.target !== "beverage" &&
                          r.target !== "payroll" &&
                          r.target !== "ignore" ? (
                            <ActionForm
                              action={setCategorySpreadAction}
                              hidden={{ label: r.label }}
                              submit="OK"
                              className="flex items-center gap-2 space-y-0"
                              buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs"
                            >
                              <Select
                                name="months"
                                aria-label={`Étalement des factures ${r.label}`}
                                defaultValue={String(r.spread)}
                                className="h-8 text-xs"
                              >
                                {SPREAD_MONTHS.map((m) => (
                                  <option key={m} value={m}>
                                    {spreadLabel(m)}
                                  </option>
                                ))}
                              </Select>
                            </ActionForm>
                          ) : (
                            <span className="text-xs text-muted">{r.spread > 1 ? spreadLabel(r.spread) : "—"}</span>
                          )}
                        </td>
                        {canClassify && (
                          <td>
                            {!r.uncategorized && (
                              <ActionForm
                                action={setCategoryTargetAction}
                                hidden={{ label: r.label }}
                                submit="OK"
                                className="flex items-center gap-2 space-y-0"
                                buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-2.5 text-xs"
                              >
                                <Select
                                  name="target"
                                  aria-label={`Poste ALTAIR pour ${r.label}`}
                                  defaultValue={r.origin === "manual" ? (r.target ?? "none") : "auto"}
                                  className="h-8 text-xs"
                                >
                                  <option value="auto">
                                    Automatique
                                    {r.suggested ? ` (${targetLabel(r.suggested)})` : " (aucun poste trouvé)"}
                                  </option>
                                  {CATEGORY_TARGETS.map((t) => (
                                    <option key={t.code} value={t.code}>
                                      {t.label}
                                    </option>
                                  ))}
                                  <option value="none">À ranger plus tard</option>
                                </Select>
                              </ActionForm>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
                <MotsDuTableau
                  mots={{
                    "Poste ALTAIR": "La ligne du bénéfice où ALTAIR range ces factures : marchandises, loyer, énergie…",
                    Étalement:
                      "Sur combien de mois répartir la facture. Exemple : une assurance payée une fois par an se répartit sur 12 mois.",
                  }}
                />
              </div>
            )}
          </Card>

          {o.unsorted.length > 0 && (
            <Card className="mt-6" data-section="pennylane-unsorted">
              <CardTitle hint="À catégoriser dans Pennylane : ALTAIR les relit à chaque lecture.">
                Factures non comptées
              </CardTitle>
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Fournisseur</th>
                      <th>N°</th>
                      <th className="text-right">HT non compté</th>
                      <th>Motif</th>
                    </tr>
                  </thead>
                  <tbody>
                    {o.unsorted.map((u) => (
                      <tr key={u.id}>
                        <td>{frDate(u.date)}</td>
                        <td>{u.supplier ?? "—"}</td>
                        <td>{u.number ?? "—"}</td>
                        <td className="num text-right">
                          {u.amountHt ? formatEUR(Money.of(u.amountHt)) : "Donnée manquante"}
                        </td>
                        <td className="text-xs">{u.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </Card>
          )}

          {(review.toConfirm.length > 0 || review.decided.length > 0) && (
            <Card className="mt-6" data-section="pennylane-to-confirm">
              <CardTitle hint="Ces factures Pennylane ressemblent à une facture déjà saisie dans ALTAIR, sans être identiques. Elles ne comptent pas tant que vous n'avez pas choisi, pour ne jamais compter deux fois.">
                Factures à confirmer ({review.toConfirm.length})
              </CardTitle>
              {review.toConfirm.length === 0 ? (
                <p className="text-sm text-muted">Aucune facture à trancher.</p>
              ) : (
                <div className="overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th scope="col">Pennylane</th>
                        <th scope="col">Achat ALTAIR qui lui ressemble</th>
                        <th scope="col">Décision</th>
                      </tr>
                    </thead>
                    <tbody>
                      {review.toConfirm.map((t) => (
                        <tr key={t.recordId} data-to-confirm={t.recordId} className="align-top">
                          <td className="text-sm">
                            {t.staleDecision && (
                              <span className="mb-1 block text-xs font-semibold text-warning">
                                Décision précédente caduque : une livraison couverte a disparu d&apos;ALTAIR.
                              </span>
                            )}
                            {t.supplier ?? "—"} · {t.number ?? "sans numéro"}
                            <span className="block text-xs text-muted">
                              {frDate(t.date)} · <span className="num">{formatEUR(Money.of(t.amountHt))}</span> HT
                            </span>
                          </td>
                          {t.statement ? (
                            <td className="text-sm" data-statement={t.recordId}>
                              Relevé : {t.statement.deliveries.length} livraisons saisies dans ALTAIR
                              <ul className="mt-1 space-y-0.5 text-xs text-muted">
                                {t.statement.deliveries.map((dl) => (
                                  <li key={dl.invoiceId}>
                                    {frDate(dl.date)} · {dl.number ?? "sans numéro"} ·{" "}
                                    <span className="num">
                                      {dl.totalHt ? formatEUR(Money.of(dl.totalHt)) : "Donnée manquante"}
                                    </span>{" "}
                                    HT
                                  </li>
                                ))}
                              </ul>
                              <span className="mt-1 block text-xs">
                                Total <span className="num">{formatEUR(Money.of(t.statement.totalHt))}</span> HT · écart
                                avec la pièce <span className="num">{formatEUR(Money.of(t.statement.gapHt))}</span>
                              </span>
                            </td>
                          ) : (
                            <td className="text-sm">
                              {t.altair.supplier ?? "—"} · {t.altair.number ?? "sans numéro"}
                              <span className="block text-xs text-muted">
                                {frDate(t.altair.date)} ·{" "}
                                <span className="num">
                                  {t.altair.totalHt ? formatEUR(Money.of(t.altair.totalHt)) : "Donnée manquante"}
                                </span>{" "}
                                HT
                              </span>
                            </td>
                          )}
                          <td>
                            {canEdit ? (
                              <div className="flex flex-wrap gap-2">
                                <ActionForm
                                  action={decideMatchAction}
                                  hidden={{
                                    recordId: t.recordId,
                                    purchaseInvoiceId: t.altair.invoiceId,
                                    decision: "same",
                                    coveredInvoiceIds: t.statement
                                      ? t.statement.deliveries.map((dl) => dl.invoiceId).join(",")
                                      : "",
                                  }}
                                  submit={t.statement ? "Même marchandise que ces livraisons" : "Même pièce"}
                                  pending="…"
                                  buttonClass={buttonClass("secondary", "sm")}
                                />
                                <ActionForm
                                  action={decideMatchAction}
                                  hidden={{
                                    recordId: t.recordId,
                                    purchaseInvoiceId: t.altair.invoiceId,
                                    decision: "distinct",
                                  }}
                                  submit="Pièce distincte, à compter"
                                  pending="…"
                                  buttonClass={buttonClass("secondary", "sm")}
                                />
                              </div>
                            ) : (
                              <span className="text-xs text-muted">À trancher par un membre qui gère le budget.</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </PhoneTable>
                </div>
              )}
              {review.decided.length > 0 && (
                <details className="mt-4">
                  <summary className="cursor-pointer text-sm font-semibold text-accent">
                    Décisions déjà prises ({review.decided.length})
                  </summary>
                  <ul className="mt-2 space-y-2 text-sm">
                    {review.decided.map((d) => (
                      <li key={d.recordId} className="flex flex-wrap items-center gap-2">
                        <Badge tone={d.decision === "same" ? "neutral" : "accent"}>
                          {d.decision === "same" ? "Même pièce" : "Pièce distincte"}
                        </Badge>
                        {d.stale && (
                          <Badge tone="warning">
                            Caduque : une livraison couverte a disparu, à trancher de nouveau
                          </Badge>
                        )}
                        <span>
                          {d.supplier ?? "—"} · {d.number ?? "sans numéro"}
                          {d.date ? ` · ${frDate(d.date)}` : ""} ↔ ALTAIR{" "}
                          {d.coveredCount > 1
                            ? `${d.coveredCount} livraisons (relevé)`
                            : (d.altairNumber ?? "sans numéro")}
                        </span>
                        <span className="text-xs text-muted">
                          {d.decidedBy ?? "Compte supprimé"}, le{" "}
                          {d.decidedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}
                        </span>
                        {canEdit && (
                          <ActionForm
                            action={undoMatchAction}
                            hidden={{ recordId: d.recordId }}
                            submit="Annuler"
                            pending="…"
                            buttonClass="text-xs font-semibold text-danger hover:underline"
                            className="inline"
                          />
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </Card>
          )}

          <section className="mt-6" aria-label="Comment c'est compté">
            <Alert tone="info" title="Comment ces factures entrent dans le résultat">
              <ul className="list-disc space-y-1 pl-4 text-xs">
                <li>
                  Achats alimentaires et boissons : au jour de la facture, sauf si l&apos;établissement a déjà ses
                  factures d&apos;achat ou ses inventaires dans ALTAIR (jamais deux fois).
                </li>
                <li>
                  Loyer, énergie, assurances, logiciels, honoraires, marketing… : répartis sur le mois de la facture ;
                  ils remplacent une charge saisie à la main pour le même poste et la même période (la saisie reste en
                  secours).
                </li>
                <li>
                  Personnel : affiché ici mais non ajouté, la masse salariale vient du planning, des pointages et des
                  contrats.
                </li>
                <li>
                  Les opérations bancaires servent à voir les entrées et sorties par catégorie ; elles ne
                  s&apos;ajoutent pas au résultat (les factures y sont déjà).
                </li>
              </ul>
            </Alert>
          </section>
        </>
      )}
    </>
  );
}
