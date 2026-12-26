import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { PENNYLANE_KINDS } from "@/lib/pennylane/client";
import { pennylaneOverview, type Comparison } from "@/lib/services/finance/pennylane-apercu";
import { todayParis } from "@/lib/web/scope";
import { FigureCard } from "@/components/finance/figure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, EmptyState, Input, Label, PageHeader } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EstablishmentPicker } from "@/components/ui/establishment-picker";
import { paidAction } from "../actions";
import { TOKEN_WARN_DAYS } from "@/lib/services/finance/pennylane-synchro";
import { disconnectAction, saveTokenAction, syncAction, testAction } from "./actions";
import { DiagnosticCard } from "./diagnostic-card";
import { TOKEN_GUIDE_FR } from "@/lib/pennylane/diagnostic";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Pennylane" };

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Connecté", tone: "success" },
  pending_verification: { label: "À vérifier", tone: "warning" },
  error: { label: "En erreur", tone: "danger" },
  not_configured: { label: "Non connecté", tone: "neutral" },
  disabled: { label: "Déconnecté", tone: "neutral" },
};
const CMP: Record<Comparison, { label: string; tone: "success" | "warning" | "danger" }> = {
  ok: { label: "Concorde", tone: "success" },
  missing_in_altair: { label: "Absente d'ALTAIR", tone: "success" },
  paid_in_pennylane: { label: "Payée dans Pennylane", tone: "warning" },
  amount_differs: { label: "Montant différent", tone: "danger" },
};
const PAY: Record<string, string> = {
  paid: "Payée",
  unpaid: "À payer",
  partial: "Partiellement payée",
  unknown: "Statut inconnu",
};
const d = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "—");
const eur = (v: string | null) => (v ? formatEUR(Money.of(v)) : "—");
const when = (x: Date) =>
  x.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
/** Jeton enregistré il y a plus de 335 jours : s'il a été créé pour 12 mois, il s'arrête dans moins d'un mois (F-24). */
const tokenEnding = (savedAt: string | null, today: string) =>
  !!savedAt && Date.parse(today) - Date.parse(savedAt) > TOKEN_WARN_DAYS * 86_400_000;
const small =
  "h-11 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 lg:h-10";

export default async function PennylanePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("bank.view");
  const central = isCentralPurchasing(s.user);
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <EmptyState title="Aucun établissement accessible" />;
  const today = todayParis();
  const configure = hasPermission(s.ctx, "connect.manage");
  const manage = hasPermission(s.ctx, "bank.manage");
  const o = await pennylaneOverview(s.ctx, est.id, today);
  // Audit Finance F-04 : « lecture seule » seulement quand Pennylane a refusé une écriture avec ce jeton.
  const st =
    o.settings.status === "connected" && o.settings.readOnlyToken
      ? { label: "Connecté, lecture seule", tone: "warning" as const }
      : (STATUS[o.settings.status] ?? STATUS.not_configured!);
  const connected = o.settings.hasToken && o.settings.status !== "disabled";
  const hidden = { establishmentId: est.id };
  const erased = typeof sp.efface === "string" && /^\d{1,7}$/.test(sp.efface) ? Number(sp.efface) : null;

  return (
    <>
      <PageHeader
        eyebrow="Finance"
        title="Pennylane"
        description="ALTAIR lit votre Pennylane : factures, paiements, banque. Pennylane reste votre comptabilité officielle."
        actions={
          <EstablishmentPicker action="/banque/pennylane" establishments={scope.establishments} selected={est.id} />
        }
      />

      {erased !== null && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`Pennylane déconnecté. Clé effacée et ${pluriel(erased, "pièce lue dans Pennylane effacée", "pièces lues dans Pennylane effacées")} d'ALTAIR. Rien n'a été supprimé dans Pennylane.`}
          />
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardTitle hint={o.settings.lastSyncAt ? `Dernière lecture : ${when(o.settings.lastSyncAt)}` : "Jamais lu"}>
            Connexion{" "}
            <Badge tone={st.tone} className="ml-2">
              {st.label}
            </Badge>
          </CardTitle>
          {o.settings.companyName && (
            <p className="mb-2 text-sm">
              Société Pennylane : <strong>{o.settings.companyName}</strong>
              {o.settings.tokenHint && <span className="text-muted"> · clé …{o.settings.tokenHint}</span>}
            </p>
          )}
          {o.settings.lastError && (
            <div className="mb-3">
              <Alert tone="danger" title={o.settings.lastError} />
            </div>
          )}
          {connected && o.settings.readOnlyToken && (
            <div className="mb-3">
              <Alert
                tone="warning"
                title="Cette clé ne permet pas de contester ni de marquer payée. Créez-en une avec « Factures fournisseurs » en « Lecture et écriture » et remplacez-la ici."
              />
            </div>
          )}
          {connected && tokenEnding(o.settings.tokenSavedAt, today) && (
            <div className="mb-3" data-token-expiry>
              <Alert
                tone="warning"
                title={`Clé enregistrée le ${d(o.settings.tokenSavedAt)} : si elle dure 12 mois, elle s'arrête bientôt. Créez-en une nouvelle dans Pennylane et remplacez-la ici.`}
              />
            </div>
          )}
          {Object.keys(o.settings.lastSync).length > 0 && (
            <ul className="mb-3 space-y-1 text-xs">
              {PENNYLANE_KINDS.map((k) => {
                const x = o.settings.lastSync[k.kind];
                return x ? (
                  <li key={k.kind} className={x.error ? "text-warning" : "text-muted"}>
                    {k.label} :{" "}
                    {x.error ? x.error : `${pluriel(x.count, "lue")}${x.truncated ? " (liste incomplète)" : ""}`}
                  </li>
                ) : null;
              })}
            </ul>
          )}
          {connected && manage && (
            <div className="mb-3 flex flex-wrap gap-2">
              <ActionForm
                action={syncAction}
                hidden={hidden}
                submit="Lire Pennylane maintenant"
                pending="Lecture de Pennylane…"
                className="space-y-2"
              />
              {configure && (
                <ActionForm
                  action={testAction}
                  hidden={hidden}
                  submit="Tester l'accès"
                  pending="Test…"
                  className="space-y-2"
                  buttonClass={small}
                />
              )}
            </div>
          )}
          {configure ? (
            <>
              <ActionForm
                action={saveTokenAction}
                hidden={hidden}
                submit={connected ? "Remplacer la clé" : "Connecter Pennylane"}
                pending="Connexion à Pennylane…"
                reset
              >
                <Label htmlFor="pl-token" required>
                  Clé d&apos;accès Pennylane (appelée « token » dans Pennylane)
                </Label>
                <Input
                  id="pl-token"
                  name="token"
                  type="password"
                  required
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={connected ? "Nouvelle clé : remplace l'ancienne" : "Collez la clé ici"}
                />
              </ActionForm>
              {/* Audit total v0.700 AX-16 (v0.705) : trois étapes en mots simples d'abord ; les cases exactes de Pennylane
                  (leurs libellés techniques « API V2 », « AFNOR Flow »…) restent juste dessous, repliées. */}
              <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-fg" data-token-steps>
                <li>Dans Pennylane, ouvrez Paramètres › Connectivité › Développeurs et créez une clé nommée ALTAIR.</li>
                <li>
                  Cochez les cases de la liste ci-dessous, en lecture seule : ALTAIR lit tout, n&apos;écrit rien sans
                  votre clic.
                </li>
                <li>Copiez la clé et collez-la ci-dessus.</li>
              </ol>
              <details className="mt-3" data-token-detail>
                <summary className="cursor-pointer text-sm font-semibold text-accent">
                  Les cases à cocher dans Pennylane, écran par écran
                </summary>
                <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted" data-token-guide>
                  <li>
                    Dans Pennylane : <strong className="text-fg">Paramètres › Connectivité › Développeurs</strong>, puis
                    « Générer un token ». Il faut être administrateur, abonnement Essentiel ou plus.
                  </li>
                  <li>
                    Nom : <strong className="text-fg">ALTAIR</strong>.
                  </li>
                  <li>
                    <strong className="text-fg">API V2</strong>, cochez :
                    <Chips items={TOKEN_GUIDE_FR.checkboxes} />
                  </li>
                  <li>
                    Colonne « Lecture seule » :
                    <Chips
                      items={[...TOKEN_GUIDE_FR.readOnly, ...TOKEN_GUIDE_FR.readWrite].sort((a, b) =>
                        a.localeCompare(b, "fr"),
                      )}
                    />
                    <details className="mt-2" data-token-write>
                      <summary className="cursor-pointer text-xs font-semibold text-accent">
                        En option : agir dans Pennylane depuis ALTAIR
                      </summary>
                      <p className="mt-1.5 text-xs">
                        Pour marquer payée, rapprocher, déposer une facture ou relier une commande depuis ALTAIR, mettez
                        plutôt en « Lecture et écriture » :
                      </p>
                      <Chips items={TOKEN_GUIDE_FR.readWrite} />
                      <p className="text-xs">
                        ALTAIR n&apos;écrit que sur votre clic, après confirmation. Sans cette option, tout est lu, rien
                        n&apos;est écrit.
                      </p>
                    </details>
                  </li>
                  <li>
                    <strong className="text-fg">API AFNOR Flow</strong>, « Lecture seule » :
                    <Chips items={TOKEN_GUIDE_FR.afnorReadOnly} />
                  </li>
                  <li>Rien dans API V1. Période de validité : la plus longue. Puis « Générer un token ».</li>
                  <li>
                    Copiez le token et collez-le ci-dessus. Il est chiffré et ne s&apos;affiche plus jamais. Ne
                    l&apos;envoyez à personne, ni par message ni par e-mail.
                  </li>
                </ol>
              </details>
              {(o.settings.hasToken || o.counts.suppliers + o.counts.customers + o.counts.transactions > 0) && (
                <div className="mt-4 space-y-2 border-t border-border pt-4">
                  <p className="text-xs text-muted">
                    Déconnecter efface la clé <strong>et tout ce qu&apos;ALTAIR a lu dans Pennylane</strong> pour cet
                    établissement (factures fournisseurs, factures clients, transactions). Rien n&apos;est supprimé dans
                    Pennylane. Vous pourrez reconnecter Pennylane plus tard : tout sera relu.
                  </p>
                  <ActionForm
                    action={disconnectAction}
                    hidden={hidden}
                    submit="Déconnecter Pennylane et effacer les pièces lues"
                    pending="Déconnexion…"
                    className="space-y-2"
                    buttonClass={`${small} text-danger hover:border-danger`}
                    confirm="Déconnecter Pennylane ? La clé et toutes les pièces lues dans Pennylane seront effacées d'ALTAIR. Rien n'est supprimé dans Pennylane."
                  />
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">Seul le propriétaire du compte peut connecter Pennylane.</p>
          )}
        </Card>

        <div className="grid min-w-0 content-start gap-4 sm:grid-cols-2">
          <FigureCard figure={o.figures.supplierDue} />
          <FigureCard figure={o.figures.customerDue} />
          {/* Vraies données 18/12 : Pennylane est la source des factures ; une facture absente des achats ALTAIR n'est pas un
              écart. Seuls les vrais désaccords sont montrés. */}
          {o.counts.suppliers > 0 && o.gaps.paid + o.gaps.amount + o.notInPennylane.length > 0 && (
            <Card className="sm:col-span-2">
              <h2 className="mb-1 text-lead font-semibold text-fg">Écarts avec ALTAIR</h2>
              <ul className="space-y-1 text-sm">
                <li>{pluriel(o.gaps.paid, "facture payée")} dans Pennylane mais à payer dans ALTAIR</li>
                <li>{pluriel(o.gaps.amount, "facture")} au montant différent</li>
                <li>
                  {pluriel(o.notInPennylane.length, "facture")} d&apos;ALTAIR introuvable
                  {o.notInPennylane.length > 1 ? "s" : ""} dans Pennylane
                </li>
              </ul>
            </Card>
          )}
        </div>
      </div>

      {o.settings.hasToken && (
        <div className="mt-6">
          <DiagnosticCard diagnostic={o.settings.diagnostic} establishmentId={est.id} canRun={configure} />
        </div>
      )}

      {o.supplierRows.length > 0 && (
        <Card className="mt-6 min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Factures fournisseurs Pennylane{" "}
            <span className="text-sm font-normal text-muted">({o.counts.suppliers})</span>
          </h2>
          <ul className="divide-y divide-border text-sm">
            {o.supplierRows.slice(0, 100).map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center gap-2 py-2"
                data-pl-invoice={r.number ?? r.externalId}
              >
                <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
                {/* Au moins 12 rem : au téléphone, le statut et l'échéance tombaient à 36 px de large (audit 23/12, tour 10). */}
                <span className="min-w-48 flex-1">
                  <span className="block truncate">{r.label ?? r.number ?? `Pièce ${r.externalId}`}</span>
                  <span className="block text-xs text-muted">
                    {PAY[r.paymentStatus]}
                    {r.dueDate ? ` · échéance ${d(r.dueDate)}` : ""}
                    {r.altair ? (
                      <>
                        {" "}
                        · ALTAIR :{" "}
                        <InvoiceLink id={r.altair.id} central={central}>
                          {r.altair.supplier} n° {r.altair.number}
                        </InvoiceLink>
                        {r.cmp === "amount_differs" ? ` (${eur(r.altair.ttc)})` : ""}
                      </>
                    ) : (
                      ""
                    )}
                  </span>
                </span>
                <span className="num font-medium">{eur(r.amount)}</span>
                <Badge tone={CMP[r.cmp].tone}>{CMP[r.cmp].label}</Badge>
                {manage && r.cmp === "paid_in_pennylane" && r.altair && (
                  <ActionForm
                    action={paidAction}
                    hidden={{ invoiceId: r.altair.id, paidAt: today }}
                    submit="Marquer payée dans ALTAIR"
                    className="space-y-1"
                    buttonClass="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs"
                  />
                )}
              </li>
            ))}
            {o.supplierRows.length > 100 && (
              <li className="py-2 text-xs text-muted">
                Les 100 plus récentes sont affichées, sur {o.supplierRows.length}.{" "}
                <LienIci href="/finance/factures" className="font-medium text-accent hover:underline">
                  Voir toutes les factures
                </LienIci>
              </li>
            )}
          </ul>
        </Card>
      )}

      {o.notInPennylane.length > 0 && (
        <Card className="mt-6 min-w-0">
          <h2 className="mb-1 text-lead font-semibold text-fg">Factures d&apos;ALTAIR introuvables dans Pennylane</h2>
          <p className="mb-2 text-xs text-muted">Pensez à les déposer dans Pennylane pour votre comptable.</p>
          <ul className="divide-y divide-border text-sm">
            {o.notInPennylane.slice(0, 50).map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-2">
                <span className="w-20 shrink-0 text-xs text-muted">{d(a.date)}</span>
                <InvoiceLink id={a.id} central={central} className="min-w-0 flex-1 truncate">
                  {a.supplier} n° {a.number}
                </InvoiceLink>
                <span className="num font-medium">{eur(a.ttc)}</span>
              </li>
            ))}
            {o.notInPennylane.length > 50 && (
              <li className="py-2 text-xs text-muted">
                Les 50 plus récentes sont affichées ; il en reste {o.notInPennylane.length - 50}.
              </li>
            )}
          </ul>
        </Card>
      )}

      {o.customers.length > 0 && (
        <Card className="mt-6 min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Factures clients Pennylane <span className="text-sm font-normal text-muted">({o.counts.customers})</span>
          </h2>
          <ul className="divide-y divide-border text-sm">
            {o.customers.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
                <span className="min-w-0 flex-1 truncate">{r.label ?? r.number ?? r.externalId}</span>
                <span className="text-xs text-muted">{PAY[r.paymentStatus]}</span>
                <span className="num font-medium">{eur(r.amount)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {o.transactions.length > 0 && (
        <Card className="mt-6 min-w-0">
          <h2 className="mb-2 text-lead font-semibold text-fg">
            Transactions Pennylane{" "}
            <span className="text-sm font-normal text-muted">({o.counts.transactions}, 50 dernières)</span>
          </h2>
          <ul className="divide-y divide-border text-sm">
            {o.transactions.map((r) => (
              <li key={r.id} className="flex items-center gap-2 py-2">
                <span className="w-20 shrink-0 text-xs text-muted">{d(r.date)}</span>
                <span className="min-w-0 flex-1 truncate">{r.label ?? r.externalId}</span>
                <span
                  className={`num font-medium ${r.amount && !Money.of(r.amount).isNegative() ? "text-success" : ""}`}
                >
                  {eur(r.amount)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!connected && !o.counts.suppliers && manage && (
        <p className="mt-6 text-xs text-muted">
          Sans Pennylane, la banque fonctionne avec vos relevés importés :{" "}
          <Link href={`/banque/import?e=${est.id}`} className="text-accent hover:underline">
            Importer un relevé
          </Link>
          .
        </p>
      )}
    </>
  );
}

function Chips({ items }: { items: readonly string[] }) {
  return (
    <span className="my-1 flex flex-wrap gap-1">
      {items.map((x) => (
        <span key={x} className="rounded bg-surface-2 px-1.5 py-0.5 text-xs text-fg">
          {x}
        </span>
      ))}
    </span>
  );
}
