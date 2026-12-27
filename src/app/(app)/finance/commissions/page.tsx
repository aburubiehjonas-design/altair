import { DansLeVolet } from "@/components/ui/dans-le-volet";
import { OpenedSince } from "@/components/ui/opened-since";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { SALES_CHANNELS, feeOverview, listFeeRules } from "@/lib/services/purchasing/fee-rules";
import { ActionForm } from "@/components/ui/action-form";
import {
  Alert,
  Badge,
  Card,
  CardTitle,
  EmptyState,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { ScopeFilter } from "@/components/shell/period-filter";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { archiveFeeRuleAction, saveFeeRuleAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Commissions et redevances" };
const fr = (v: string) => v.replace(/\.?0+$/, "").replace(".", ",");
const frDay = (d: string) => d.split("-").reverse().join("/");
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs";

function RuleFields({
  establishments,
  d,
}: {
  establishments: { id: string; name: string }[];
  d: Partial<Record<string, string>>;
}) {
  const id = d.id ?? "new";
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <Label htmlFor={`fr-est-${id}`} required>
          Établissement
        </Label>
        <Select id={`fr-est-${id}`} name="establishmentId" defaultValue={d.establishmentId}>
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`fr-kind-${id}`} required>
          Type
        </Label>
        <Select id={`fr-kind-${id}`} name="kind" defaultValue={d.kind ?? "plateforme"}>
          <option value="plateforme">Commission de plateforme</option>
          <option value="franchise">Redevance de franchise ou de marque</option>
        </Select>
      </div>
      <div>
        <Label htmlFor={`fr-label-${id}`} required>
          Nom
        </Label>
        <Input id={`fr-label-${id}`} name="label" defaultValue={d.label} maxLength={80} placeholder="Uber Eats" />
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <div>
          <Label htmlFor={`fr-rate-${id}`}>Taux</Label>
          <Input
            id={`fr-rate-${id}`}
            name="ratePct"
            inputMode="decimal"
            defaultValue={d.ratePct ? fr(d.ratePct) : ""}
            placeholder="30"
          />
        </div>
        <div>
          <Label htmlFor={`fr-basis-${id}`}>du CA</Label>
          <Select id={`fr-basis-${id}`} name="basis" defaultValue={d.basis ?? "ttc"} className="w-20">
            <option value="ttc">TTC</option>
            <option value="ht">HT</option>
          </Select>
        </div>
      </div>
      <div>
        <Label
          htmlFor={`fr-pay-${id}`}
          aide="Un mot du moyen de paiement tel qu'il sort de votre caisse. Avec « uber », toutes les ventes payées par « Uber Eats » comptent."
        >
          Moyen de paiement contenant
        </Label>
        <Input
          id={`fr-pay-${id}`}
          name="matchPayment"
          defaultValue={d.matchPayment ?? ""}
          maxLength={40}
          placeholder="uber"
        />
      </div>
      <div>
        <Label htmlFor={`fr-ch-${id}`}>Canal de vente</Label>
        <Select id={`fr-ch-${id}`} name="matchChannel" defaultValue={d.matchChannel ?? ""}>
          <option value="">Tous</option>
          {Object.entries(SALES_CHANNELS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label
          htmlFor={`fr-fixed-${id}`}
          aide="Un montant fixe demandé chaque mois en plus du pourcentage, sans la TVA. Vide s'il n'y en a pas."
        >
          Forfait mensuel HT
        </Label>
        <Input
          id={`fr-fixed-${id}`}
          name="fixedMonthlyHt"
          inputMode="decimal"
          defaultValue={d.fixedMonthlyHt ? fr(d.fixedMonthlyHt) : ""}
          placeholder="0,00"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <Label htmlFor={`fr-from-${id}`} required>
            Depuis
          </Label>
          <Input
            id={`fr-from-${id}`}
            name="validFrom"
            type="date"
            defaultValue={d.validFrom}
            className="!px-2 !text-meta"
          />
        </div>
        <div>
          <Label htmlFor={`fr-to-${id}`}>Jusqu&apos;au</Label>
          <Input
            id={`fr-to-${id}`}
            name="validTo"
            type="date"
            defaultValue={d.validTo ?? ""}
            className="!px-2 !text-meta"
          />
        </div>
      </div>
    </div>
  );
}

export default async function CommissionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: true });
  const canEdit = hasPermission(s.ctx, "expenses.create");
  const today = todayParis();
  const [rules, archived, overview] = await Promise.all([
    listFeeRules(s.ctx, scope.establishmentIds),
    listFeeRules(s.ctx, scope.establishmentIds, { archived: true }),
    feeOverview(s.ctx, scope.establishmentIds, scope.period, today),
  ]);
  const ests = scope.establishments
    .filter((e) => scope.establishmentIds.includes(e.id))
    .map((e) => ({ id: e.id, name: e.name }));
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const byRule = new Map(overview.detail.map((d) => [d.ruleId, d]));
  const total = Money.sum(overview.detail.map((d) => Money.of(d.amountHt)));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Commissions et redevances"
        description="Uber Eats, Deliveroo, TheFork ou une franchise prennent une part de vos ventes. Indiquez le taux de votre contrat une fois : ALTAIR compte cette charge chaque jour. Quand la vraie facture arrive, elle remplace l'estimation. Rien n'est compté deux fois."
        actions={
          <ScopeFilter
            action="/finance/commissions"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {overview.detected.length > 0 && (
        <div className="mb-6" data-detected={overview.detected.length}>
          <Alert
            tone="info"
            title={`${pluriel(overview.detected.length, "plateforme repérée")} dans vos ventes des 90 derniers jours, sans commission réglée`}
          >
            <ul className="mt-2 space-y-3">
              {overview.detected.map((d) => (
                <li key={`${d.establishmentId}-${d.label}`} className="text-sm">
                  <p>
                    <strong>{d.label}</strong> · {estName.get(d.establishmentId)} · {pluriel(d.tickets, "vente")},{" "}
                    {formatEUR(Money.of(d.amountTtc))} TTC
                  </p>
                  {canEdit && (
                    <ActionForm
                      action={saveFeeRuleAction}
                      submit="Ajouter cette commission"
                      className="mt-1 flex flex-wrap items-end gap-2 space-y-0"
                      buttonClass={small}
                      hidden={{
                        establishmentId: d.establishmentId,
                        kind: "plateforme",
                        label: d.label,
                        basis: "ttc",
                        matchPayment: d.matchPayment ?? "",
                        matchChannel: d.matchChannel ?? "",
                        validFrom: d.validFrom,
                      }}
                    >
                      <div>
                        <Label htmlFor={`det-${d.label}-${d.establishmentId}`}>Taux du contrat (%)</Label>
                        <Input
                          id={`det-${d.label}-${d.establishmentId}`}
                          name="ratePct"
                          inputMode="decimal"
                          defaultValue={d.typicalPct === "0" ? "" : d.typicalPct}
                          className="h-8 w-24"
                        />
                      </div>
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs">
              Taux proposé : valeur courante du marché, à remplacer par celui de votre contrat. La règle commence le 1er
              janvier, ou après votre dernier mois clôturé.
            </p>
          </Alert>
        </div>
      )}
      <Card className="mb-6" data-section="fee-rules">
        <CardTitle
          hint={
            rules.length
              ? `Du ${frDay(scope.period.from)} au ${frDay(scope.period.to)} : ${formatEUR(total.round())} HT estimés avant remplacement par les factures réelles`
              : undefined
          }
        >
          Règles en vigueur
        </CardTitle>
        {!rules.length ? (
          <EmptyState title="Aucune commission ni redevance réglée">
            {overview.detected.length
              ? "Ajoutez une plateforme repérée ci-dessus ou une règle ci-dessous."
              : "Ajoutez une règle ci-dessous."}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>Règle</th>
                  <th>Établissement</th>
                  <th>Assiette</th>
                  <th className="text-right">Ventes concernées</th>
                  <th className="text-right">Charge estimée HT</th>
                  {canEdit && (
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rules.map(({ rule: r, establishmentName }) => {
                  const d = byRule.get(r.id);
                  return (
                    <tr key={r.id} data-fee-rule={r.label}>
                      <td>
                        <span className="font-medium">{r.label}</span>{" "}
                        <Badge>{r.kind === "plateforme" ? "plateforme" : "franchise"}</Badge>
                        <p className="text-xs text-muted">
                          {fr(r.ratePct)} % du CA {r.basis.toUpperCase()}
                          {r.fixedMonthlyHt ? ` + ${formatEUR(Money.of(r.fixedMonthlyHt))} HT / mois` : ""} · depuis le{" "}
                          {frDay(r.validFrom)}
                          {r.validTo ? ` jusqu'au ${frDay(r.validTo)}` : ""}
                        </p>
                      </td>
                      <td className="text-xs">{establishmentName}</td>
                      <td className="text-xs text-muted">
                        {[
                          r.matchPayment ? `paiement « ${r.matchPayment} »` : null,
                          r.matchChannel ? SALES_CHANNELS[r.matchChannel as keyof typeof SALES_CHANNELS] : null,
                        ]
                          .filter(Boolean)
                          .join(" et ") || "toutes les ventes"}
                      </td>
                      <td className="num text-right">{d ? formatEUR(Money.of(d.base).round()) : "—"}</td>
                      <td className="num text-right">
                        {d && d.days ? (
                          formatEUR(Money.of(d.amountHt).round())
                        ) : (
                          <span className="text-xs text-muted">hors période</span>
                        )}
                      </td>
                      {canEdit && (
                        // Toute la largeur de la fiche au téléphone, que le formulaire soit déjà écrit ou non.
                        <td className="col-span-full text-right">
                          <details>
                            <summary className="cursor-pointer text-xs text-accent">Modifier</summary>
                            <DansLeVolet>
                              <div className="mt-2 text-left sm:min-w-160">
                                <ActionForm action={saveFeeRuleAction} hidden={{ id: r.id }} submit="Enregistrer">
                                  <OpenedSince />
                                  <RuleFields
                                    establishments={ests}
                                    d={{
                                      id: r.id,
                                      establishmentId: r.establishmentId,
                                      kind: r.kind,
                                      label: r.label,
                                      ratePct: r.ratePct,
                                      basis: r.basis,
                                      validFrom: r.validFrom,
                                      matchChannel: r.matchChannel ?? "",
                                      matchPayment: r.matchPayment ?? "",
                                      fixedMonthlyHt: r.fixedMonthlyHt ?? "",
                                      validTo: r.validTo ?? "",
                                    }}
                                  />
                                </ActionForm>
                                <ActionForm
                                  action={archiveFeeRuleAction}
                                  hidden={{ id: r.id, archived: "1" }}
                                  submit="Archiver cette règle"
                                  buttonClass={small}
                                  className="mt-2"
                                />
                              </div>
                            </DansLeVolet>
                          </details>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </PhoneTable>
          </div>
        )}
        <details className="mt-3 text-xs text-muted">
          <summary className="cursor-pointer py-1 font-semibold">Comment c&apos;est calculé</summary>
          <p className="mt-2">
            Charge du jour = ventes concernées du jour × taux + forfait mensuel ÷ jours du mois. Statut : donnée
            estimée. Une facture ou une charge réelle du même poste (même établissement) remplace l&apos;estimation des
            jours qu&apos;elle couvre ; si elle nomme une plateforme (« Uber »), seule la règle de cette plateforme est
            remplacée. Une facture d&apos;achat couvre son mois. Une vente ne paie qu&apos;une commission de plateforme
            : la règle la plus précise compte (« paiement uber » avant « Livraison »). Un mois clôturé ne change plus :
            pour un nouveau taux, donnez une date de fin à l&apos;ancienne règle et ajoutez-en une nouvelle.
          </p>
        </details>
      </Card>
      {canEdit && ests.length > 0 && (
        <Card className="mb-6">
          <CardTitle>Ajouter une règle</CardTitle>
          <ActionForm action={saveFeeRuleAction} submit="Ajouter" reset>
            <RuleFields establishments={ests} d={{ validFrom: today }} />
          </ActionForm>
        </Card>
      )}
      {archived.length > 0 && (
        <Card>
          <CardTitle>Règles archivées</CardTitle>
          <ul className="space-y-2 text-sm">
            {archived.map(({ rule: r, establishmentName }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {r.label} · {fr(r.ratePct)} % · {establishmentName}
                </span>
                {canEdit && (
                  <ActionForm
                    action={archiveFeeRuleAction}
                    hidden={{ id: r.id, archived: "0" }}
                    submit="Rétablir"
                    buttonClass={small}
                    className="space-y-0"
                  />
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
