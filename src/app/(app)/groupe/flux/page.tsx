import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { intercompanyOverview, intercompanySuggestions } from "@/lib/services/team/intercompany";
import { FLOW_KINDS, flowKindLabel } from "@/lib/group/intercompany";
import { Money, formatEUR } from "@/lib/finance";
import { parseScope, todayParis } from "@/lib/web/scope";
import { periodLabel } from "@/lib/reports/period";
import { frDate } from "@/lib/team/development";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  PageHeader,
  Select,
  buttonClass,
  tableClass,
} from "@/components/ui/primitives";
import { GroupNav } from "@/components/shell/group-nav";
import { addFlowAction, cancelFlowAction, resolveSuggestionAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Flux entre sociétés" };
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const label = "mb-1.5 block text-meta font-medium text-fg/90";

export default async function IntercompanyPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const nav = <GroupNav />;
  if (s.ctx.establishmentIds !== null) {
    return (
      <>
        <PageHeader eyebrow={s.org.name} title="Flux entre sociétés" />
        {nav}
        <Alert tone="info" title="Réservé aux personnes qui voient tous les établissements du groupe." />
      </>
    );
  }
  const { period, error } = parseScope(sp, []);
  const today = todayParis();
  const canManage = hasPermission(s.ctx, "bank.manage");
  const [o, suggestions] = await Promise.all([
    intercompanyOverview(s.ctx, period),
    intercompanySuggestions(s.ctx, today),
  ]);
  const e = o.eliminations;

  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Flux entre sociétés"
        description={
          <>
            Refacturations, loyers, prestations de direction, prêts, comptes courants et dividendes entre vos sociétés,{" "}
            {periodLabel(period)}. ALTAIR les repère tout seul dans les factures d&apos;achat et les relevés bancaires.
          </>
        }
        actions={
          <form method="get" className="flex flex-wrap items-end gap-2" aria-label="Période">
            <div>
              <label htmlFor="ic-from" className={label}>
                Du
              </label>
              <Input id="ic-from" type="date" name="from" defaultValue={period.from} className="h-9 text-meta" />
            </div>
            <div>
              <label htmlFor="ic-to" className={label}>
                Au
              </label>
              <Input id="ic-to" type="date" name="to" defaultValue={period.to} className="h-9 text-meta" />
            </div>
            <SubmitOnChange />
            <button className={buttonClass("secondary", "sm") + " h-9"}>Appliquer</button>
          </form>
        }
      />
      {nav}
      {error && (
        <div className="mb-4">
          <Alert tone="warning" title={error} />
        </div>
      )}
      {o.companies.length < 2 ? (
        <EmptyState
          title="Une seule société"
          action={
            <Link href="/administration" className={buttonClass("secondary", "sm")}>
              Administration
            </Link>
          }
        >
          Les flux entre sociétés apparaissent dès que le compte compte au moins deux sociétés (par exemple une holding
          et sa filiale).
        </EmptyState>
      ) : (
        <>
          {suggestions.length > 0 && (
            <Card className="mb-6" data-suggestions>
              <CardTitle hint="12 derniers mois : fournisseur ou libellé bancaire qui désigne une autre société du groupe">
                À classer ({suggestions.length})
              </CardTitle>
              <ul className="divide-y divide-border/60 text-sm">
                {suggestions.slice(0, 30).map((x) => (
                  <li
                    key={`${x.source}-${x.id}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                    data-suggestion={x.id}
                  >
                    <span className="min-w-0">
                      <Badge>{x.source === "facture" ? "Facture" : "Banque"}</Badge> {frDate(x.date)} · {x.label}
                      <span className="block text-xs text-muted">
                        {x.payerName} → {x.payeeName} · <span className="num">{eur(x.amountHt)}</span>
                        {x.source === "facture" ? " HT" : ""}
                      </span>
                    </span>
                    {canManage && (
                      <span className="flex flex-wrap items-center gap-2">
                        <ActionForm
                          action={resolveSuggestionAction}
                          hidden={{ source: x.source, id: x.id }}
                          submit="Ajouter"
                          buttonClass={buttonClass("primary", "sm")}
                          className="flex items-center gap-2 space-y-0"
                        >
                          <Select
                            name="kind"
                            defaultValue={x.suggestedKind}
                            aria-label="Nature"
                            className="h-8 text-xs"
                          >
                            {FLOW_KINDS.map((k) => (
                              <option key={k.code} value={k.code}>
                                {k.label}
                              </option>
                            ))}
                          </Select>
                        </ActionForm>
                        <ActionForm
                          action={resolveSuggestionAction}
                          hidden={{ source: x.source, id: x.id, ignore: "1" }}
                          submit="Ignorer"
                          buttonClass={buttonClass("ghost", "sm")}
                          className="space-y-0"
                        />
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <section aria-label="Montants à éliminer" className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-xs text-muted">Flux de la période</p>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
                {o.total === null ? "Aucun" : eur(o.total)}
              </p>
              <p className="mt-1 text-xs text-muted">{pluriel(e.count, "opération")}, montants HT.</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Chiffre d&apos;affaires et charges internes</p>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
                {eur(e.internalRevenueAndCharges)}
              </p>
              <p className="mt-1 text-xs text-muted">
                À retirer des deux côtés : s&apos;annulent dans le résultat d&apos;ensemble.
              </p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Dividendes internes</p>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">{eur(e.internalDividends)}</p>
              <p className="mt-1 text-xs text-muted">Effet sur la somme des résultats : {eur(e.resultImpact)}.</p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Encours prêts et comptes courants</p>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
                {o.balances.length ? eur(Money.sum(o.balances.map((b) => Money.of(b.amount))).toFixed()) : "Aucun"}
              </p>
              <p className="mt-1 text-xs text-muted">Au {frDate(period.to)}, d&apos;après les flux enregistrés.</p>
            </Card>
          </section>
          <Alert tone="info" title="À valider par l'expert-comptable">
            {o.note} Les conventions entre sociétés (trésorerie, prestations, bail) doivent exister par écrit ; notez
            leur référence sur chaque flux.
          </Alert>

          <div className="mt-6 grid items-start gap-6 xl:grid-cols-[1fr_22rem]">
            <Card>
              <CardTitle>Flux enregistrés</CardTitle>
              {!o.flows.length ? (
                <p className="text-sm text-muted">Aucun flux sur la période.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className={tableClass} data-flows>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Nature</th>
                        <th>De → vers</th>
                        <th className="text-right">Montant HT</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {o.flows.map((f) => (
                        <tr key={f.id} data-flow={f.id}>
                          <td className="text-xs">{frDate(f.flowDate)}</td>
                          <td>
                            {flowKindLabel(f.kind)}
                            <p className="text-xs text-muted">
                              {f.label}
                              {f.agreementRef ? ` · convention ${f.agreementRef}` : ""} ·{" "}
                              {f.source === "saisie"
                                ? "saisi"
                                : f.source === "facture"
                                  ? "repris d'une facture"
                                  : "repris de la banque"}
                            </p>
                          </td>
                          <td className="text-xs">
                            {f.payerName} → {f.payeeName}
                          </td>
                          <td className="num text-right">{eur(f.amountHt)}</td>
                          <td>
                            {canManage && (
                              <details>
                                <summary className="cursor-pointer text-xs text-accent">Annuler</summary>
                                <ActionForm
                                  action={cancelFlowAction}
                                  hidden={{ id: f.id }}
                                  submit="Annuler le flux"
                                  buttonClass={buttonClass("ghost", "sm")}
                                  className="mt-1"
                                >
                                  <Input
                                    name="reason"
                                    required
                                    placeholder="Motif"
                                    aria-label="Motif"
                                    className="h-8 w-full text-xs"
                                  />
                                </ActionForm>
                              </details>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {o.balances.length > 0 && (
                <>
                  <h3 className="mb-2 mt-6 text-sm font-semibold text-fg">Encours au {frDate(period.to)}</h3>
                  <ul className="text-sm">
                    {o.balances.map((b) => (
                      <li key={`${b.nature}${b.creditorId}${b.debtorId}`} className={b.negative ? "text-danger" : ""}>
                        {b.nature === "pret" ? "Prêt" : "Compte courant"} : {b.debtorName} doit{" "}
                        <span className="num">{eur(b.amount)}</span> à {b.creditorName}
                        {b.negative ? " (plus remboursé que versé : vérifiez les flux)" : ""}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {e.byKind.length > 0 && (
                <>
                  <h3 className="mb-2 mt-6 text-sm font-semibold text-fg">Par nature</h3>
                  <ul className="text-sm">
                    {e.byKind.map((k) => (
                      <li key={k.kind}>
                        {k.label} : <span className="num">{eur(k.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
            {canManage && (
              <Card>
                <CardTitle>Saisir un flux</CardTitle>
                <ActionForm action={addFlowAction} submit="Enregistrer" reset>
                  <div>
                    <label htmlFor="f-k" className={label}>
                      Nature
                    </label>
                    <Select id="f-k" name="kind" className="h-9 w-full text-sm">
                      {FLOW_KINDS.map((k) => (
                        <option key={k.code} value={k.code}>
                          {k.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="f-p" className={label}>
                      Société qui paie
                    </label>
                    <Select id="f-p" name="payerCompanyId" className="h-9 w-full text-sm">
                      {o.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.legalName}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="f-b" className={label}>
                      Société qui reçoit
                    </label>
                    <Select
                      id="f-b"
                      name="payeeCompanyId"
                      defaultValue={o.companies[1]?.id}
                      className="h-9 w-full text-sm"
                    >
                      {o.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.legalName}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="f-l" className={label}>
                      Libellé
                    </label>
                    <Input id="f-l" name="label" required className="h-9 w-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="f-d" className={label}>
                        Date
                      </label>
                      <Input
                        id="f-d"
                        name="flowDate"
                        type="date"
                        required
                        defaultValue={today}
                        className="h-9 w-full"
                      />
                    </div>
                    <div>
                      <label htmlFor="f-a" className={label}>
                        Montant HT (€)
                      </label>
                      <Input id="f-a" name="amountHt" required inputMode="decimal" className="h-9 w-full" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="f-v" className={label}>
                        TVA (€)
                      </label>
                      <Input id="f-v" name="vatAmount" inputMode="decimal" className="h-9 w-full" />
                    </div>
                    <div>
                      <label htmlFor="f-c" className={label}>
                        Convention
                      </label>
                      <Input id="f-c" name="agreementRef" placeholder="Réf." className="h-9 w-full" />
                    </div>
                  </div>
                </ActionForm>
              </Card>
            )}
          </div>
        </>
      )}
    </>
  );
}
