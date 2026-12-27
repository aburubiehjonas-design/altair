import { PhoneFold } from "@/components/ui/phone-fold";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { Money, formatEUR } from "@/lib/finance";
import { BANK_CATEGORIES, DEFAULT_RULES, bankCategoryLabel } from "@/lib/bank/rules";
import { listAccounts, listRules } from "@/lib/services/finance/bank";
import { todayParis } from "@/lib/web/scope";
import { ActionForm } from "@/components/ui/action-form";
import { OpenedSince } from "@/components/ui/opened-since";
import { Alert, Card, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import {
  archiveAccountAction,
  deleteAccountAction,
  defaultRulesAction,
  removeRuleAction,
  ruleAction,
  saveAccountAction,
} from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Comptes et règles" };
const count = (v: unknown) => (typeof v === "string" && /^\d{1,7}$/.test(v) ? Number(v) : null);
const sel = "h-10 w-full rounded-btn border border-border px-3 text-sm text-fg shadow-xs";
const btn = "inline-flex h-12 w-full items-center justify-center rounded-btn px-4 text-sm font-semibold lg:h-10";
const DIR: Record<string, string> = { in: "entrées", out: "sorties", any: "entrées et sorties" };

function AccountFields({
  a,
  today,
}: {
  a?: {
    id: string;
    name: string;
    bankName: string | null;
    ibanLast4: string | null;
    openingBalance: string;
    openingDate: string;
    alertThreshold: string;
  };
  today: string;
}) {
  const k = a?.id ?? "new";
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <Label htmlFor={`a-name-${k}`} required>
          Nom du compte
        </Label>
        <Input id={`a-name-${k}`} name="name" required maxLength={80} defaultValue={a?.name ?? "Compte courant"} />
      </div>
      <div>
        <Label htmlFor={`a-bank-${k}`}>Banque</Label>
        <Input id={`a-bank-${k}`} name="bankName" maxLength={80} defaultValue={a?.bankName ?? ""} />
      </div>
      <div>
        <Label htmlFor={`a-iban-${k}`}>4 derniers caractères de l&apos;IBAN</Label>
        <Input
          id={`a-iban-${k}`}
          name="ibanLast4"
          maxLength={40}
          defaultValue={a?.ibanLast4 ?? ""}
          placeholder="Ex. 0143"
          autoComplete="off"
        />
      </div>
      <div>
        <Label htmlFor={`a-thr-${k}`}>Seuil d&apos;alerte (€)</Label>
        <Input
          id={`a-thr-${k}`}
          name="alertThreshold"
          inputMode="decimal"
          defaultValue={a ? Money.of(a.alertThreshold).toFixed().replace(".", ",") : "0"}
        />
      </div>
      <div>
        <Label htmlFor={`a-ob-${k}`} required>
          Solde au début (€)
        </Label>
        <Input
          id={`a-ob-${k}`}
          name="openingBalance"
          required
          inputMode="decimal"
          defaultValue={a ? Money.of(a.openingBalance).toFixed().replace(".", ",") : ""}
          placeholder="Ex. 12 450,30"
        />
      </div>
      <div>
        <Label htmlFor={`a-od-${k}`} required>
          À la date du
        </Label>
        <Input id={`a-od-${k}`} name="openingDate" type="date" required defaultValue={a?.openingDate ?? today} />
      </div>
    </div>
  );
}

export default async function AccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const manage = hasPermission(s.ctx, "bank.manage");
  const manageShared = manage && (await coversAllEstablishments(s.ctx));
  const today = todayParis();
  const removed = count(sp.supprime),
    reopened = count(sp.factures) ?? 0;
  const [accounts, rules] = await Promise.all([
    listAccounts(s.ctx, est.id, { includeArchived: true }),
    listRules(s.ctx),
  ]);
  // Règles courantes pas encore là, sans compter celles que l'utilisateur a rangées autrement.
  const known = new Set(rules.map((r) => `${r.direction}|${r.keyword.toLowerCase()}`));
  const missingRules = DEFAULT_RULES.filter((r) => !known.has(`${r.direction}|${r.keyword}`)).length;
  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Comptes et règles"
        actions={
          <EstablishmentPicker action="/banque/comptes" establishments={scope.establishments} selected={est.id} />
        }
        description="ALTAIR ne se connecte pas à votre banque : il lit les relevés que vous importez. Le solde de départ et sa date servent de point de départ."
      />
      {removed !== null && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`Compte supprimé avec ${pluriel(removed, "opération")}${reopened ? ` ; ${pluriel(reopened, "facture remise")} à payer` : ""}.`}
          />
        </div>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="space-y-4">
          {accounts.map((a) => (
            <Card key={a.account.id}>
              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-lead font-semibold text-fg">
                  {a.account.name}
                  {a.account.archivedAt && <span className="ml-2 text-xs font-normal text-muted">(archivé)</span>}
                </h2>
                <span className="num font-semibold">{formatEUR(Money.of(a.balance))}</span>
              </div>
              {manage && !a.account.archivedAt ? (
                <ActionForm
                  action={saveAccountAction}
                  hidden={{ id: a.account.id, establishmentId: est.id }}
                  submit="Enregistrer"
                  buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
                >
                  <OpenedSince />
                  <AccountFields a={a.account} today={today} />
                </ActionForm>
              ) : (
                <p className="text-sm text-muted">
                  Solde de départ {formatEUR(Money.of(a.account.openingBalance))} au{" "}
                  {a.account.openingDate.split("-").reverse().join("/")}.
                </p>
              )}
              {manage && (
                <ActionForm
                  action={archiveAccountAction}
                  hidden={{ id: a.account.id, archived: a.account.archivedAt ? "0" : "1" }}
                  submit={a.account.archivedAt ? "Réactiver" : "Archiver le compte"}
                  className="mr-2 mt-3 inline-block space-y-0! align-top max-sm:mr-0 max-sm:block"
                  buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 max-sm:w-full"
                />
              )}
              {manage && (
                <ActionForm
                  action={deleteAccountAction}
                  hidden={{ id: a.account.id, establishmentId: est.id }}
                  submit="Supprimer le compte et ses opérations"
                  confirm={`Supprimer définitivement le compte « ${a.account.name} », ses relevés et ses ${pluriel(a.transactions, "opération")} ? Les factures payées par ces opérations redeviennent à payer.`}
                  className="mt-3 inline-block space-y-0! align-top max-sm:block"
                  buttonClass="inline-flex h-10 items-center justify-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8 disabled:opacity-50 max-sm:w-full"
                />
              )}
            </Card>
          ))}
          {manage && (
            <Card>
              <h2 className="mb-3 text-lead font-semibold text-fg">
                {accounts.length ? "Ajouter un compte" : "Votre compte bancaire"}
              </h2>
              <ActionForm
                action={saveAccountAction}
                hidden={{ establishmentId: est.id }}
                submit="Ajouter le compte"
                buttonClass={`${btn} bg-accent text-white shadow-accent hover:bg-accent-strong`}
              >
                <AccountFields today={today} />
              </ActionForm>
            </Card>
          )}
        </div>
        <Card>
          <h2 className="mb-1 text-lead font-semibold text-fg">Règles de classement</h2>
          <p className="mb-3 text-xs text-muted">
            Quand le libellé contient le mot, l&apos;opération est classée à l&apos;import. Le mot le plus long
            l&apos;emporte.
          </p>
          {rules.length ? (
            <PhoneFold label={`Voir les règles (${rules.length})`} className="max-sm:mb-4">
              <ul className="mb-4 divide-y divide-border text-sm">
                {rules.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center gap-2 py-2.5">
                    <span className="min-w-0 flex-1">
                      « {r.keyword} » <span className="text-muted">({DIR[r.direction]})</span> →{" "}
                      {bankCategoryLabel(r.category)}
                    </span>
                    {manageShared && (
                      <ActionForm
                        action={removeRuleAction}
                        hidden={{ id: r.id }}
                        submit="Retirer"
                        confirm={`Retirer la règle « ${r.keyword} » ? Les opérations déjà classées le restent ; les prochaines ne le seront plus par cette règle.`}
                        className="space-y-0!"
                        buttonClass="inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
                      />
                    )}
                  </li>
                ))}
              </ul>
            </PhoneFold>
          ) : (
            <p className="mb-3 text-sm text-muted">Aucune règle.</p>
          )}
          {manage && (
            <>
              {missingRules > 0 && (
                <ActionForm
                  action={defaultRulesAction}
                  submit={
                    rules.length
                      ? `Ajouter ${pluriel(missingRules, "règle courante")} (remise carte, URSSAF, prêt…)`
                      : "Ajouter les règles courantes (URSSAF, remise carte, EDF…)"
                  }
                  className="mb-4 space-y-1"
                  buttonClass={`${btn} border border-accent/40 bg-accent-soft text-accent hover:border-accent`}
                />
              )}
              <ActionForm
                action={ruleAction}
                hidden={{ apply: "1" }}
                submit="Ajouter la règle"
                reset
                buttonClass={`${btn} border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2`}
              >
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <Label
                      htmlFor="r-kw"
                      required
                      aide="Un mot qui revient dans le texte de l'opération sur votre relevé. Avec « METRO », toutes les opérations de Metro sont rangées seules."
                    >
                      Mot du libellé
                    </Label>
                    <Input id="r-kw" name="keyword" required minLength={2} maxLength={60} placeholder="Ex. METRO" />
                  </div>
                  <div>
                    <Label
                      htmlFor="r-dir"
                      aide="Sorties : l'argent que vous payez. Entrées : l'argent que vous recevez."
                    >
                      Sens
                    </Label>
                    <select id="r-dir" name="direction" className={sel}>
                      <option value="any">Les deux</option>
                      <option value="out">Sorties</option>
                      <option value="in">Entrées</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="r-cat" required>
                      Catégorie
                    </Label>
                    <select id="r-cat" name="category" required className={sel}>
                      {BANK_CATEGORIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </ActionForm>
            </>
          )}
        </Card>
      </div>
    </>
  );
}
