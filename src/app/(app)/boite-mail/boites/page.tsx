import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { googleOAuthConfig } from "@/lib/services/account/google-account";
import { listMailAccounts } from "@/lib/services/core/mailbox";
import { listEstablishments } from "@/lib/services/account/structure";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";
import { disconnectAction, syncNowAction } from "../actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Boîtes reliées" };
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
const when = (d: Date | null) =>
  d
    ? new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(d)
    : "jamais";
const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50";

export default async function MailAccountsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("mail.view");
  const sp = await searchParams;
  const ok = one(sp.relie),
    err = one(sp.erreur);
  const accounts = await listMailAccounts(s.ctx);
  const manage = hasPermission(s.ctx, "mail.manage");
  const cfg = googleOAuthConfig();
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Mail"
        title="Boîtes mail reliées"
        description="Reliez une ou plusieurs boîtes Gmail en un clic. ALTAIR lit les e-mails reçus (lecture seule) toutes les 30 minutes ; il ne modifie, ne supprime et n'envoie rien depuis ces boîtes."
      />
      {ok && (
        <div className="mb-4">
          <Alert tone="success" title={ok} />
        </div>
      )}
      {err && (
        <div className="mb-4">
          <Alert tone="danger" title={err} />
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-3">
        <Card className="min-w-0 xl:col-span-2">
          <CardTitle hint={`${pluriel(accounts.length, "boîte")}`}>Vos boîtes</CardTitle>
          {!accounts.length ? (
            <p className="text-sm text-muted">Aucune boîte reliée pour l&apos;instant.</p>
          ) : (
            <ul className="divide-y divide-border/60" data-accounts>
              {accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {a.email}{" "}
                      <span className="text-xs text-muted">
                        · {a.provider === "gmail" ? "Gmail" : "Outlook"} · {a.establishment ?? "toute l'organisation"}
                      </span>
                    </p>
                    <p className="text-xs text-muted">
                      Dernière lecture : {when(a.lastSyncAt)}
                      {a.nextSyncAt ? ` · prochaine : ${when(a.nextSyncAt)}` : ""}
                    </p>
                    {a.lastError && <p className="text-xs text-danger">{a.lastError}</p>}
                  </div>
                  <Badge tone={a.status === "connected" ? "success" : "danger"}>
                    {a.status === "connected" ? "Reliée" : "En échec"}
                  </Badge>
                  {manage && (
                    <>
                      <ActionForm
                        action={syncNowAction}
                        hidden={{ id: a.id }}
                        submit="Lire maintenant"
                        pending="Lecture…"
                        buttonClass={small}
                        className="space-y-1"
                      />
                      {a.status !== "connected" && cfg.ok && (
                        <a
                          href={`/connect/oauth/gmail${a.establishmentId ? `?e=${a.establishmentId}` : ""}`}
                          className={small}
                        >
                          Relier à nouveau
                        </a>
                      )}
                      <ActionForm
                        action={disconnectAction}
                        hidden={{ id: a.id }}
                        submit="Retirer"
                        pending="Retrait…"
                        buttonClass={small}
                        className="space-y-1"
                        confirm={`Retirer ${a.email} ? Les e-mails et pièces lus par ALTAIR seront effacés d'ALTAIR (rien n'est touché dans Gmail ; les pièces déjà classées dans Documents ou Maintenance restent).`}
                      />
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {manage && (
            <div className="mt-6 border-t border-border pt-4">
              <h3 className="mb-2 text-body font-semibold text-fg">Relier une boîte Gmail</h3>
              {!cfg.ok ? (
                <Alert tone="warning" title="Connexion Google pas encore disponible">
                  {cfg.reason}
                </Alert>
              ) : (
                <form method="get" action="/connect/oauth/gmail" className="flex flex-wrap items-end gap-2">
                  <label className="text-xs text-muted">
                    Boîte de
                    <select
                      name="e"
                      defaultValue={s.ctx.establishmentIds === null ? "" : ests[0]?.id}
                      className="mt-1 block h-10 rounded-btn border border-border px-3 text-sm text-fg shadow-xs"
                    >
                      {s.ctx.establishmentIds === null && <option value="">Toute l&apos;organisation</option>}
                      {ests.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" className={buttonClass()}>
                    Se connecter avec Google
                  </button>
                </form>
              )}
              <p className="mt-2 text-xs text-muted">
                Sur la page de Google, choisissez la boîte puis cochez « Afficher vos e-mails et vos paramètres ».
                Outlook (Microsoft 365) : à venir.
              </p>
            </div>
          )}
        </Card>
        <Card className="min-w-0">
          <CardTitle>Ce qu&apos;ALTAIR fait de vos e-mails</CardTitle>
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
            <li>
              Boîte de réception commune à toutes vos boîtes, triée : factures, devis, attestations, réservations,
              commandes.
            </li>
            <li>Factures, devis et attestations en PDF ou photo gardés, montants lus dans le PDF (sans IA).</li>
            <li>
              Facture retrouvée dans Pennylane, chez vos fournisseurs et dans les pannes qui attendent leur facture.
            </li>
            <li>La direction est prévenue de chaque facture ou attestation reçue (cloche, e-mail, téléphone).</li>
            <li>Rien n&apos;est payé, envoyé ni écrit dans Pennylane : tout se vérifie d&apos;abord.</li>
          </ul>
          <h3 className="mt-4 text-body font-semibold text-fg">En attente de Google</h3>
          <p className="mt-1 text-xs text-muted">
            La lecture Gmail est un droit « restreint » chez Google. Tant que l&apos;application Google d&apos;ALTAIR
            est en mode test, seules les adresses ajoutées comme testeurs peuvent la relier et l&apos;accès expire au
            bout de 7 jours (il faut relier la boîte à nouveau). Pour l&apos;ouvrir à tous les restaurants, Google doit
            valider l&apos;application et une évaluation de sécurité annuelle est demandée.
          </p>
        </Card>
      </div>
    </>
  );
}
