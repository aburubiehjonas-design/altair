import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { dueLabel } from "@/lib/business-docs/rules";
import {
  REGISTER_KINDS,
  RESULTS,
  TOPICS,
  VIGILANCE_LABEL,
  VIGILANCE_SOURCE,
  VIGILANCE_TONE,
  isRegisterKind,
  resultLabel,
  resultTone,
  topicOf,
  type RegisterKind,
} from "@/lib/admin/registers";
import {
  ASSET_CATEGORIES,
  ASSET_THRESHOLD_SOURCE,
  FINANCINGS,
  LIFE_SOURCE,
  assetCategoryLabel,
  financingLabel,
} from "@/lib/admin/assets";
import { listRegister, registerChoices, vigilanceOverview } from "@/lib/services/compliance/registers";
import { assetLinkCandidates, assetSuggestions, listAssets } from "@/lib/services/finance/fixed-assets";
import { todayParis } from "@/lib/web/scope";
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
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  addAssetAction,
  addEntryAction,
  cancelEntryAction,
  disposeAssetAction,
  linkAssetAction,
  unlinkAssetAction,
} from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Registres" };
const fr = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";
const area = "w-full rounded-btn border border-border px-3 py-2 text-sm text-fg";
const STATE_TONE = { expired: "danger", soon: "warning", ok: "success", none: "neutral", never: "danger" } as const;
const stateText = (state: string, days: number | null) =>
  state === "never" ? "Jamais consigné" : dueLabel(state as "ok", days);

type Tab = RegisterKind | "immobilisations";

export default async function RegistresPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("compliance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const assetsView = hasPermission(s.ctx, "finance.view");
  const raw = typeof sp.r === "string" ? sp.r : "exercice_incendie";
  const tab: Tab =
    raw === "immobilisations" && assetsView ? "immobilisations" : isRegisterKind(raw) ? raw : "exercice_incendie";
  const manage = hasPermission(s.ctx, "compliance.manage");
  const today = todayParis();
  const tabs: { code: Tab; label: string }[] = [
    ...REGISTER_KINDS.map((k) => ({ code: k.code as Tab, label: k.label })),
    ...(assetsView ? [{ code: "immobilisations" as Tab, label: "Immobilisations et crédit-bail" }] : []),
  ];
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Conformité"
        title="Registres"
        description="Registres tenus sans papier : EPI remis, exercices incendie, contrôles réglementaires, attestations de vigilance, immobilisations. Remplis tout seuls quand la donnée existe déjà (Documents, Achats, Pennylane), datés et jamais effacés."
        actions={
          <EstablishmentPicker
            action="/conformite/registres"
            establishments={scope.establishments}
            selected={est?.id ?? ""}
          />
        }
      />
      {!est ? (
        <EmptyState title="Aucun établissement accessible" />
      ) : (
        <>
          <nav aria-label="Registres" className="mb-5 flex flex-wrap gap-1.5">
            {tabs.map((t) => (
              <Link
                key={t.code}
                href={`/conformite/registres?e=${est.id}&r=${t.code}`}
                aria-current={t.code === tab ? "page" : undefined}
                className={`rounded-full border px-3 py-1.5 text-xs ${t.code === tab ? "border-accent bg-accent-soft font-medium text-fg" : "border-border text-muted hover:border-accent"}`}
              >
                {t.label}
              </Link>
            ))}
            {hasPermission(s.ctx, "team.view") && (
              <Link
                href="/equipe/formations"
                className="rounded-full border border-border px-3 py-1.5 text-xs text-muted hover:border-accent"
              >
                Formations des salariés →
              </Link>
            )}
          </nav>
          {tab === "immobilisations" ? (
            <Assets establishmentId={est.id} today={today} manage={hasPermission(s.ctx, "purchases.manage")} />
          ) : tab === "vigilance" ? (
            <Vigilance establishmentId={est.id} today={today} manage={manage} />
          ) : (
            <Register kind={tab} establishmentId={est.id} today={today} manage={manage} />
          )}
        </>
      )}
    </>
  );
}

async function Register({
  kind,
  establishmentId,
  today,
  manage,
}: {
  kind: RegisterKind;
  establishmentId: string;
  today: string;
  manage: boolean;
}) {
  const s = await requirePage("compliance.view");
  const [{ entries, latest }, choices] = await Promise.all([
    listRegister(s.ctx, establishmentId, kind, today),
    registerChoices(s.ctx, establishmentId),
  ]);
  const meta = REGISTER_KINDS.find((k) => k.code === kind)!;
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="min-w-0 space-y-6">
        {kind === "controle" && (
          <Alert tone="info" title="Rempli tout seul depuis Documents">
            Chaque rapport de contrôle rangé dans Documents (extincteurs, électricité, gaz, hotte, alarme, commission de
            sécurité, dératisation, analyses) avec sa date d&apos;émission devient une ligne de ce registre, avec son
            organisme et son échéance.{" "}
            <Link href={`/documents?e=${establishmentId}`} className="text-accent hover:underline">
              Déposer un rapport
            </Link>
          </Alert>
        )}
        {latest.length > 0 && (
          <Card data-testid="register-latest">
            <CardTitle hint="dernière réalisation par type ; périodicité proposée à valider par un professionnel">
              Où en est-on ?
            </CardTitle>
            <ul className="divide-y divide-border text-sm">
              {latest.map((l) => {
                const t = topicOf(kind, l.topic);
                return (
                  <li
                    key={l.topic}
                    className="flex flex-wrap items-start justify-between gap-2 py-2"
                    data-topic={l.topic}
                  >
                    <div className="min-w-0">
                      <p className="font-medium">{t?.label ?? l.topic}</p>
                      <p className="text-xs text-muted">
                        {l.last
                          ? `Dernière fois le ${fr(l.last.performedOn)}${l.last.nextDueOn ? ` · prochaine avant le ${fr(l.last.nextDueOn)}` : ""}`
                          : "Aucune réalisation consignée"}
                        {t?.source ? ` · ${t.source}` : ""}
                      </p>
                    </div>
                    <Badge tone={STATE_TONE[l.state as keyof typeof STATE_TONE] ?? "neutral"}>
                      {stateText(l.state, l.days)}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        <Card>
          <CardTitle hint={meta.hint}>{meta.label}</CardTitle>
          {!entries.length ? (
            <EmptyState title="Rien de consigné pour l'instant">
              {manage ? "Ajoutez la première ligne avec le formulaire." : "La direction tient ce registre."}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className={tableClass} data-testid="register-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>{kind === "epi" ? "Salarié" : kind === "vigilance" ? "Fournisseur" : "Organisme"}</th>
                    <th>Détail</th>
                    <th>Échéance</th>
                    <th>Pièce</th>
                    {manage && <th />}
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.id} className={e.cancelledAt ? "opacity-50" : undefined}>
                      <td className="num whitespace-nowrap">{fr(e.performedOn)}</td>
                      <td>
                        {e.title}
                        {e.source === "document" && (
                          <Badge tone="info" className="ml-1">
                            Automatique
                          </Badge>
                        )}
                        {e.cancelledAt && <span className="block text-xs text-danger">Annulée : {e.cancelReason}</span>}
                      </td>
                      <td>
                        {kind === "epi"
                          ? (e.employeeName ?? "—")
                          : kind === "vigilance"
                            ? (e.supplierName ?? "—")
                            : (e.organism ?? "—")}
                      </td>
                      <td className="text-xs">
                        {e.quantity !== null && (
                          <span>
                            Quantité {e.quantity}
                            {e.size ? ` · taille ${e.size}` : ""}.{" "}
                          </span>
                        )}
                        {e.participants !== null && (
                          <span>
                            {pluriel(e.participants, "participant")}
                            {e.durationMinutes ? ` · ${e.durationMinutes} min` : ""}.{" "}
                          </span>
                        )}
                        {e.result && <Badge tone={resultTone(e.result)}>{resultLabel(e.result)}</Badge>}
                        {e.observations && (
                          <span className="block whitespace-pre-line text-muted">{e.observations}</span>
                        )}
                        <span className="block text-muted">par {e.by}</span>
                      </td>
                      <td className="num whitespace-nowrap">{fr(e.nextDueOn)}</td>
                      <td>
                        {e.documentId ? (
                          e.documentReadable ? (
                            <Link href={`/documents/${e.documentId}`} className="text-accent hover:underline">
                              {e.documentTitle}
                            </Link>
                          ) : (
                            <span className="text-xs text-muted">Document restreint</span>
                          )
                        ) : (
                          "—"
                        )}
                      </td>
                      {manage && (
                        <td>
                          {!e.cancelledAt && (
                            <details>
                              <summary className="cursor-pointer text-xs text-accent">Annuler</summary>
                              <ActionForm
                                action={cancelEntryAction}
                                hidden={{ id: e.id }}
                                submit="Confirmer"
                                buttonClass={small}
                                className="mt-1 space-y-1"
                              >
                                <Input
                                  name="reason"
                                  required
                                  minLength={3}
                                  maxLength={500}
                                  placeholder="Motif (erreur de saisie…)"
                                  aria-label="Motif de l'annulation"
                                />
                              </ActionForm>
                            </details>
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
      </div>
      {manage && (
        <Card className="h-fit min-w-0" id="ajouter">
          <CardTitle hint="la prochaine échéance est proposée si vous la laissez vide">Ajouter</CardTitle>
          <ActionForm action={addEntryAction} hidden={{ establishmentId, kind }} submit="Enregistrer" reset>
            <div>
              <Label htmlFor="r-topic" required>
                Type
              </Label>
              <Select id="r-topic" name="topic" required>
                {TOPICS[kind].map((t) => (
                  <option key={t.code} value={t.code}>
                    {t.label}
                    {t.months ? ` (tous les ${t.months} mois)` : ""}
                  </option>
                ))}
              </Select>
            </div>
            {kind === "epi" && (
              <div>
                <Label htmlFor="r-emp" required>
                  Salarié
                </Label>
                <Select id="r-emp" name="employeeId" required>
                  <option value="">Choisir…</option>
                  {choices.employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} ({e.team})
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {kind === "vigilance" && (
              <div>
                <Label htmlFor="r-sup" required>
                  Fournisseur
                </Label>
                <Select id="r-sup" name="supplierId" required>
                  <option value="">Choisir…</option>
                  {choices.suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            {kind !== "epi" && kind !== "vigilance" && (
              <div>
                <Label htmlFor="r-org">Organisme ou prestataire</Label>
                <Input id="r-org" name="organism" maxLength={160} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="r-on" required>
                  {kind === "epi" ? "Remis le" : kind === "vigilance" ? "Attestation du" : "Réalisé le"}
                </Label>
                <Input id="r-on" name="performedOn" type="date" required max={today} defaultValue={today} />
              </div>
              <div>
                <Label htmlFor="r-due">Prochaine échéance</Label>
                <Input id="r-due" name="nextDueOn" type="date" />
              </div>
            </div>
            {kind === "epi" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="r-q">Quantité</Label>
                  <Input id="r-q" name="quantity" type="number" min={1} max={1000} defaultValue={1} />
                </div>
                <div>
                  <Label htmlFor="r-sz">Taille</Label>
                  <Input id="r-sz" name="size" maxLength={20} />
                </div>
              </div>
            )}
            {kind === "exercice_incendie" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="r-p" required>
                    Participants
                  </Label>
                  <Input id="r-p" name="participants" type="number" min={0} max={10000} required />
                </div>
                <div>
                  <Label htmlFor="r-d">Durée (min)</Label>
                  <Input id="r-d" name="durationMinutes" type="number" min={1} max={1440} />
                </div>
              </div>
            )}
            {(kind === "controle" || kind === "exercice_incendie") && (
              <div>
                <Label htmlFor="r-res">Résultat</Label>
                <Select id="r-res" name="result" defaultValue="">
                  <option value="">Non renseigné</option>
                  {RESULTS.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label htmlFor="r-obs">
                {kind === "exercice_incendie" ? "Observations (temps d'évacuation, difficultés)" : "Observations"}
              </Label>
              <textarea id="r-obs" name="observations" rows={2} maxLength={2000} className={area} />
            </div>
            {choices.documents.length > 0 && (
              <div>
                <Label htmlFor="r-doc">Pièce jointe (module Documents)</Label>
                <Select id="r-doc" name="documentId" defaultValue="">
                  <option value="">Aucune</option>
                  {choices.documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </Select>
                <Link
                  href={`/documents/nouveau?e=${establishmentId}`}
                  className="mt-1 inline-block text-xs text-accent hover:underline"
                >
                  Ajouter un document
                </Link>
              </div>
            )}
          </ActionForm>
        </Card>
      )}
    </div>
  );
}

async function Vigilance({
  establishmentId,
  today,
  manage,
}: {
  establishmentId: string;
  today: string;
  manage: boolean;
}) {
  const s = await requirePage("compliance.view");
  const v = await vigilanceOverview(s.ctx, establishmentId, today);
  return (
    <div className="space-y-6">
      <Alert tone="info" title="Fournisseurs repérés tout seuls dans vos achats">
        {VIGILANCE_SOURCE} Période : du {fr(v.since)} au {fr(today)}.
      </Alert>
      <Card>
        <CardTitle hint="attestation URSSAF à renouveler tous les 6 mois">Attestations de vigilance</CardTitle>
        {!v.rows.length ? (
          <EmptyState title="Aucun fournisseur au-dessus du seuil">
            Les achats des 12 derniers mois (module Achats) n&apos;atteignent 5 000 € HT chez aucun fournisseur.
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className={tableClass} data-testid="vigilance-table">
              <thead>
                <tr>
                  <th>Fournisseur</th>
                  <th className="text-right">Achats HT sur 12 mois</th>
                  <th>Dernière attestation</th>
                  <th>État</th>
                </tr>
              </thead>
              <tbody>
                {v.rows.map((r) => (
                  <tr key={r.supplierId} data-supplier={r.name}>
                    <td>
                      {r.name}
                      {r.siret && <span className="block text-xs text-muted">SIRET {r.siret}</span>}
                    </td>
                    <td className="num text-right">
                      {eur(r.totalHt)}
                      <span className="block text-xs text-muted">{pluriel(r.invoices, "facture")}</span>
                    </td>
                    <td>
                      {r.attestation
                        ? `${fr(r.attestation.performedOn)}${r.attestation.nextDueOn ? ` · à renouveler avant le ${fr(r.attestation.nextDueOn)}` : ""}`
                        : "—"}
                    </td>
                    <td>
                      <Badge tone={r.concerned ? VIGILANCE_TONE[r.state] : "neutral"}>
                        {r.concerned ? VIGILANCE_LABEL[r.state] : "Sous le seuil"}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Register kind="vigilance" establishmentId={establishmentId} today={today} manage={manage} />
    </div>
  );
}

async function Assets({ establishmentId, today, manage }: { establishmentId: string; today: string; manage: boolean }) {
  const s = await requirePage("finance.view");
  const [reg, sug, choices] = await Promise.all([
    listAssets(s.ctx, establishmentId, today),
    assetSuggestions(s.ctx, establishmentId, today),
    registerChoices(s.ctx, establishmentId),
  ]);
  // FIN-008 : un bien acheté sans pièce liée est amorti ; sa facture, si elle est aussi en charge, se lie ici (choix de l'utilisateur).
  const canLink = hasPermission(s.ctx, "purchases.manage");
  const linkable = canLink
    ? reg.items.filter((a) => a.financing === "achat" && !a.purchaseInvoiceId && !a.pennylaneRecordId)
    : [];
  const candidates = new Map(
    await Promise.all(linkable.map(async (a) => [a.id, await assetLinkCandidates(s.ctx, a.id)] as const)),
  );
  return (
    <div className="space-y-6">
      <Alert tone="warning" title="Estimation, pas un résultat comptable">
        Amortissement linéaire indicatif calculé par ALTAIR au prorata des jours. Le tableau officiel des
        immobilisations reste celui de votre expert-comptable (Pennylane). {LIFE_SOURCE}
        {!reg.fiscalYearEndMonth && (
          <>
            {" "}
            Exercice supposé clos le 31 décembre :{" "}
            <Link href="/conformite/calendrier#reglages" className="text-accent hover:underline">
              indiquer le mois de clôture
            </Link>
            .
          </>
        )}
      </Alert>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="asset-totals">
        {[
          ["Valeur d'origine (achats)", reg.totals.grossHt],
          ["Valeur nette estimée", reg.totals.netBookValue],
          ["Dotation estimée de l'exercice", reg.totals.dotationThisYear],
          ["Loyers restants (crédit-bail)", reg.totals.leaseCommitments],
        ].map(([l, v]) => (
          <Card key={l}>
            <p className="text-xs text-muted">{l}</p>
            <p className="num mt-1 text-xl font-semibold">{eur(v!)}</p>
          </Card>
        ))}
      </div>
      {manage && (sug.purchases.length > 0 || sug.pennylane.length > 0) && (
        <Card data-testid="asset-suggestions">
          <CardTitle hint={ASSET_THRESHOLD_SOURCE}>À inscrire au registre (trouvé dans vos factures)</CardTitle>
          <ul className="divide-y divide-border text-sm">
            {sug.purchases.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {p.supplierName} · facture {p.number} du {fr(p.date)} ·{" "}
                  <span className="num">{eur(p.totalHt)} HT</span>
                </span>
                <SuggestForm
                  establishmentId={establishmentId}
                  label={`${p.supplierName} (facture ${p.number})`}
                  date={p.date}
                  amountHt={Money.of(p.totalHt).toFixed()}
                  supplierId={p.supplierId}
                  invoiceKey="purchaseInvoiceId"
                  invoiceId={p.id}
                />
              </li>
            ))}
            {sug.pennylane.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  {p.thirdParty ?? p.label ?? "Facture"} · {p.number ?? ""} du {fr(p.date)} ·{" "}
                  <span className="num">{eur(p.totalHt)} HT</span> <Badge tone="info">Pennylane</Badge>
                </span>
                {p.date && p.totalHt ? (
                  <SuggestForm
                    establishmentId={establishmentId}
                    label={p.label ?? p.thirdParty ?? "Immobilisation"}
                    date={p.date}
                    amountHt={p.totalHt}
                    supplierId={null}
                    invoiceKey="pennylaneRecordId"
                    invoiceId={p.id}
                  />
                ) : (
                  <span className="text-xs text-muted">Date ou montant manquant</span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <Card className="min-w-0">
          <CardTitle hint="biens en service d'abord ; cliquez pour voir le plan d'amortissement">
            Registre des immobilisations
          </CardTitle>
          {!reg.items.length ? (
            <EmptyState title="Aucun bien inscrit">
              Inscrivez vos équipements depuis les factures proposées ou avec le formulaire.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border text-sm" data-testid="asset-list">
              {reg.items.map((a) => (
                <li key={a.id} className={`py-3 ${a.disposedOn ? "opacity-60" : ""}`}>
                  <details>
                    <summary className="flex cursor-pointer flex-wrap items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="font-medium">{a.label}</span> <Badge>{assetCategoryLabel(a.category)}</Badge>{" "}
                        <Badge tone={a.financing === "achat" ? "neutral" : "info"}>{financingLabel(a.financing)}</Badge>
                        <span className="block text-xs text-muted">
                          Depuis le {fr(a.acquiredOn)}
                          {a.supplierName ? ` · ${a.supplierName}` : ""}
                          {a.disposedOn ? ` · sorti le ${fr(a.disposedOn)} (${a.disposalReason})` : ""}
                        </span>
                      </span>
                      <span className="num text-right text-xs">
                        {a.financing === "achat" ? (
                          <>
                            {eur(a.amountHt)} HT
                            <span className="block text-muted">valeur nette estimée {eur(a.netBookValue)}</span>
                          </>
                        ) : (
                          <>
                            {eur(a.leaseMonthlyHt)} HT / mois
                            <span className="block text-muted">
                              {a.lease?.ended
                                ? "contrat terminé"
                                : `${a.lease?.months} mois restants · ${eur(a.lease?.remainingHt ?? null)}`}
                            </span>
                          </>
                        )}
                      </span>
                    </summary>
                    {a.schedule.length > 0 && (
                      <table className={`${tableClass} mt-2`}>
                        <thead>
                          <tr>
                            <th>Exercice</th>
                            <th className="text-right">Dotation</th>
                            <th className="text-right">Cumul</th>
                            <th className="text-right">Valeur nette</th>
                          </tr>
                        </thead>
                        <tbody>
                          {a.schedule.map((r) => (
                            <tr key={r.from}>
                              <td className="num">
                                {fr(r.from)} – {fr(r.to)}
                              </td>
                              <td className="num text-right">{eur(r.dotation)}</td>
                              <td className="num text-right">{eur(r.cumulated)}</td>
                              <td className="num text-right">{eur(r.netBookValue)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {a.financing !== "achat" && (
                      <p className="mt-2 text-xs">
                        Fin du contrat le {fr(a.leaseEndOn)}
                        {a.leaseResidualHt ? ` · option d'achat ${eur(a.leaseResidualHt)} HT` : ""}.
                      </p>
                    )}
                    {a.notes && <p className="mt-1 text-xs text-muted">{a.notes}</p>}
                    {canLink && a.financing === "achat" && (a.purchaseInvoiceId || a.pennylaneRecordId) && (
                      <ActionForm
                        action={unlinkAssetAction}
                        hidden={{ id: a.id }}
                        submit="Retirer le lien à la pièce d'achat"
                        buttonClass={small}
                        className="mt-2 space-y-0"
                      >
                        <p className="text-xs text-muted">
                          Lié à {a.purchaseInvoiceId ? "une facture des achats" : "une pièce Pennylane"} : elle
                          n&apos;est pas comptée en charge. Si ce n&apos;est pas la bonne pièce, retirez le lien puis
                          choisissez la bonne.
                        </p>
                      </ActionForm>
                    )}
                    {candidates.has(a.id) && (
                      <div
                        className="mt-2 rounded-btn border border-warning/30 bg-warning/5 p-2 text-xs"
                        data-asset-link
                      >
                        <p className="mb-1">
                          Aucune pièce d&apos;achat liée : le bien est amorti. Si sa facture est aussi comptée en charge
                          (achats ou Pennylane), choisissez-la pour qu&apos;elle ne soit pas comptée deux fois. Une
                          charge saisie à la main se corrige dans Finance › Charges.
                        </p>
                        {candidates.get(a.id)!.length ? (
                          <ActionForm
                            action={linkAssetAction}
                            hidden={{ id: a.id }}
                            submit="Lier cette pièce"
                            buttonClass={small}
                            className="flex flex-wrap items-end gap-2 space-y-0"
                          >
                            <div className="min-w-56 flex-1">
                              <Label htmlFor={`l-${a.id}`} required>
                                Pièce d&apos;achat (90 jours autour de l&apos;acquisition)
                              </Label>
                              <Select id={`l-${a.id}`} name="doc" required defaultValue="">
                                <option value="" disabled>
                                  Choisir…
                                </option>
                                {candidates.get(a.id)!.map((c) => (
                                  <option key={c.id} value={`${c.kind}:${c.id}`}>
                                    {c.kind === "pennylaneRecordId" ? "Pennylane" : "Achats"} · {c.supplierName ?? "?"}{" "}
                                    · {c.number ?? "sans numéro"} · {c.date ? fr(c.date) : "?"} ·{" "}
                                    {c.totalHt
                                      ? `${eur(c.totalHt)} HT`
                                      : c.totalTtc
                                        ? `${eur(c.totalTtc)} TTC (taxe inconnue)`
                                        : "montant inconnu"}
                                  </option>
                                ))}
                              </Select>
                            </div>
                          </ActionForm>
                        ) : (
                          <p className="text-muted">
                            Aucune facture d&apos;achat ni pièce Pennylane à 90 jours de l&apos;acquisition.
                          </p>
                        )}
                      </div>
                    )}
                    {manage && !a.disposedOn && (
                      <ActionForm
                        action={disposeAssetAction}
                        hidden={{ id: a.id }}
                        submit="Sortir du registre"
                        buttonClass={small}
                        className="mt-2 flex flex-wrap items-end gap-2 space-y-0"
                      >
                        <div>
                          <Label htmlFor={`d-on-${a.id}`} required>
                            Date de sortie
                          </Label>
                          <Input id={`d-on-${a.id}`} name="disposedOn" type="date" required defaultValue={today} />
                        </div>
                        <div className="min-w-48 flex-1">
                          <Label htmlFor={`d-r-${a.id}`} required>
                            Motif
                          </Label>
                          <Input
                            id={`d-r-${a.id}`}
                            name="reason"
                            required
                            minLength={3}
                            maxLength={300}
                            placeholder="Vendu, mis au rebut, fin de contrat…"
                          />
                        </div>
                      </ActionForm>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {manage && (
          <Card className="h-fit min-w-0">
            <CardTitle>Inscrire un bien</CardTitle>
            <ActionForm action={addAssetAction} hidden={{ establishmentId }} submit="Inscrire" reset>
              <div>
                <Label htmlFor="a-l" required>
                  Bien
                </Label>
                <Input
                  id="a-l"
                  name="label"
                  required
                  minLength={2}
                  maxLength={160}
                  placeholder="Ex. Four mixte 10 niveaux"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="a-c" required>
                    Catégorie
                  </Label>
                  <Select id="a-c" name="category">
                    {ASSET_CATEGORIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label} ({c.lifeMonths / 12} ans)
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="a-f" required>
                    Financement
                  </Label>
                  <Select id="a-f" name="financing">
                    {FINANCINGS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="a-on" required>
                    Mise en service
                  </Label>
                  <Input id="a-on" name="acquiredOn" type="date" required defaultValue={today} />
                </div>
                <div>
                  <Label htmlFor="a-ht">Coût HT (achat)</Label>
                  <Input id="a-ht" name="amountHt" inputMode="decimal" placeholder="0,00" />
                </div>
              </div>
              <div>
                <Label htmlFor="a-life">Durée d&apos;amortissement (mois, vide = selon la catégorie)</Label>
                <Input id="a-life" name="usefulLifeMonths" type="number" min={1} max={600} />
              </div>
              <fieldset className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3">
                <legend className="px-1 text-xs text-muted">Crédit-bail ou location financière</legend>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="a-lm">Loyer mensuel HT</Label>
                    <Input id="a-lm" name="leaseMonthlyHt" inputMode="decimal" />
                  </div>
                  <div>
                    <Label htmlFor="a-le">Fin du contrat</Label>
                    <Input id="a-le" name="leaseEndOn" type="date" />
                  </div>
                </div>
                <div>
                  <Label htmlFor="a-lr">Option d&apos;achat HT</Label>
                  <Input id="a-lr" name="leaseResidualHt" inputMode="decimal" />
                </div>
              </fieldset>
              <div>
                <Label htmlFor="a-s">Fournisseur</Label>
                <Select id="a-s" name="supplierId" defaultValue="">
                  <option value="">—</option>
                  {choices.suppliers.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="a-n">Note</Label>
                <Input id="a-n" name="notes" maxLength={1000} />
              </div>
            </ActionForm>
          </Card>
        )}
      </div>
    </div>
  );
}

function SuggestForm({
  establishmentId,
  label,
  date,
  amountHt,
  supplierId,
  invoiceKey,
  invoiceId,
}: {
  establishmentId: string;
  label: string;
  date: string;
  amountHt: string;
  supplierId: string | null;
  invoiceKey: "purchaseInvoiceId" | "pennylaneRecordId";
  invoiceId: string;
}) {
  return (
    <ActionForm
      action={addAssetAction}
      hidden={{
        establishmentId,
        label: label.slice(0, 160),
        financing: "achat",
        acquiredOn: date,
        amountHt,
        supplierId: supplierId ?? "",
        [invoiceKey]: invoiceId,
      }}
      submit="Inscrire"
      buttonClass={small}
      className="flex flex-wrap items-center gap-2 space-y-0"
    >
      <Select name="category" aria-label="Catégorie" className="h-8 text-xs">
        {ASSET_CATEGORIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.label}
          </option>
        ))}
      </Select>
    </ActionForm>
  );
}
