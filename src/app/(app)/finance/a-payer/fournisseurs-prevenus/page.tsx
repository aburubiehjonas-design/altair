import { PhoneTable } from "@/components/ui/phone-table";
import { FormPending } from "@/components/ui/form-pending";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { Money, formatEUR } from "@/lib/finance";
import {
  NOTICE_STATUS_LABELS,
  PAID_VIA_LABELS,
  buildNoticeMail,
  getPaymentNoticeSettings,
  paymentNoticeLog,
  paymentNoticeSuppliers,
  type NoticeStatus,
} from "@/lib/services/purchasing/supplier-payment-notices";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { toggleNoticesAction, toggleSupplierAction } from "./actions";

export const metadata: Metadata = { title: "Fournisseurs prévenus" };

const day = (d: string | null) => (d ? d.split("-").reverse().join("/") : "Donnée manquante");
const STATUS_TONE: Record<NoticeStatus, "success" | "neutral" | "warning" | "danger"> = {
  en_file: "success",
  historique: "neutral",
  sans_email: "warning",
  fournisseur_inconnu: "warning",
  desactive: "neutral",
  sans_boite: "danger",
};

/** Exemple d'e-mail (données fictives) : ce que reçoit le fournisseur. */
const EXAMPLE = buildNoticeMail({
  sender: "Votre restaurant",
  supplier: "Fournisseur exemple",
  lines: [{ number: "F-2026-0412", date: "2026-12-02", amountTtc: "1234.56", paidOn: "2026-12-15", viaBank: true }],
});

export default async function SupplierNoticesPage() {
  const s = await requirePage("finance.view");
  const [settings, suppliers, log] = await Promise.all([
    getPaymentNoticeSettings(s.ctx),
    paymentNoticeSuppliers(s.ctx),
    paymentNoticeLog(s.ctx, 200),
  ]);
  const canManage = hasPermission(s.ctx, "pennylane.write") && (await coversAllEstablishments(s.ctx));
  const withoutEmail = suppliers.filter((x) => x.enabled && !x.to).length;

  return (
    <>
      <PageHeader
        eyebrow="Finance › À payer"
        title="Fournisseurs prévenus"
        description="Quand une facture fournisseur est payée, dans Pennylane ou directement depuis la banque, ALTAIR envoie un e-mail au fournisseur avec la ou les factures réglées. Une seule fois par facture."
        actions={
          <Link
            href="/finance/a-payer"
            className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2"
          >
            Retour à « À payer »
          </Link>
        }
      />

      <Card className="mb-6" data-section="notice-switch">
        <CardTitle
          hint={
            settings.enabled && settings.enabledAt
              ? `Activé le ${settings.enabledAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}. Les factures déjà payées à ce moment n'ont reçu aucun e-mail.`
              : "Éteint : aucun e-mail n'est envoyé aux fournisseurs."
          }
        >
          Prévenir automatiquement le fournisseur quand sa facture est payée
        </CardTitle>
        <div className="mt-3">
          {canManage ? (
            <form action={toggleNoticesAction}>
              <FormPending />
              <input type="hidden" name="enabled" value={settings.enabled ? "0" : "1"} />
              <button
                type="submit"
                className={
                  settings.enabled
                    ? "inline-flex min-h-10 max-w-full items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold shadow-xs hover:bg-surface-2"
                    : "inline-flex min-h-10 max-w-full items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong"
                }
              >
                {settings.enabled ? "Arrêter les e-mails" : "Prévenir mes fournisseurs"}
              </button>
            </form>
          ) : (
            <Badge tone={settings.enabled ? "success" : "neutral"}>{settings.enabled ? "Activé" : "Éteint"}</Badge>
          )}
        </div>
        <ul className="mt-3 space-y-1.5 text-sm text-muted">
          <li>• Facture passée « payée » dans Pennylane (paiement fait dans Pennylane, ou virement rapproché).</li>
          <li>
            • Virement fait depuis la banque sans passer par Pennylane : ALTAIR le retrouve dans les transactions lues
            par Pennylane (même montant au centime, nom du fournisseur dans le libellé) et prévient sans attendre.
          </li>
          <li>• Plusieurs factures du même fournisseur payées ensemble : un seul e-mail qui les liste.</li>
          <li>• Adresse utilisée : l'e-mail de la fiche fournisseur (Achats), sinon celui des commandes.</li>
        </ul>
        <details className="mt-4 rounded-lg border border-border bg-surface-2/50 p-3 text-sm">
          <summary className="cursor-pointer font-semibold">Voir l'e-mail reçu par le fournisseur (exemple)</summary>
          <p className="mt-3 font-semibold">{EXAMPLE.subject}</p>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm text-fg">{EXAMPLE.text}</pre>
        </details>
      </Card>

      {withoutEmail > 0 && (
        <div className="mb-4">
          <Alert
            tone="warning"
            title={`${withoutEmail} fournisseur${withoutEmail > 1 ? "s n'ont" : " n'a"} pas d'adresse e-mail`}
          >
            Ajoutez-la dans sa fiche (Achats › Fournisseurs) pour qu'il soit prévenu.
          </Alert>
        </div>
      )}

      <Card className="mb-6" id="fournisseurs" data-section="notice-suppliers">
        <CardTitle hint="Décochez un fournisseur pour qu'il ne reçoive jamais cet e-mail.">Fournisseurs</CardTitle>
        {suppliers.length ? (
          <ul className="mt-2 divide-y divide-border/70">
            {suppliers.map((x) => (
              <li
                key={x.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5"
                data-supplier={x.enabled ? "on" : "off"}
              >
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate font-semibold text-fg">{x.name}</p>
                  <p className="truncate text-xs text-muted">{x.to ?? "Pas d'adresse e-mail"}</p>
                </div>
                {canManage ? (
                  <form action={toggleSupplierAction}>
                    <FormPending />
                    <input type="hidden" name="id" value={x.id} />
                    <input type="hidden" name="enabled" value={x.enabled ? "0" : "1"} />
                    <button
                      type="submit"
                      aria-pressed={x.enabled}
                      className="text-xs font-medium text-muted underline-offset-2 hover:text-fg hover:underline"
                    >
                      {x.enabled ? <Badge tone="success">Prévenu</Badge> : <Badge tone="neutral">Exclu</Badge>}{" "}
                      <span className="ml-1">{x.enabled ? "Exclure" : "Inclure"}</span>
                    </button>
                  </form>
                ) : (
                  <Badge tone={x.enabled ? "success" : "neutral"}>{x.enabled ? "Prévenu" : "Exclu"}</Badge>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="Aucun fournisseur">Les fournisseurs se créent dans Achats.</EmptyState>
        )}
      </Card>

      <Card data-section="notice-log">
        <CardTitle hint="Les 200 dernières factures payées vues par ALTAIR, avec l'e-mail envoyé ou la raison pour laquelle rien n'est parti.">
          Journal des envois
        </CardTitle>
        {log.length ? (
          <PhoneTable className={`${tableClass} mt-2`}>
            <thead>
              <tr>
                <th>Vu le</th>
                <th>Fournisseur</th>
                <th>Facture</th>
                <th className="text-right">Montant TTC</th>
                <th>Paiement</th>
                <th>E-mail</th>
              </tr>
            </thead>
            <tbody>
              {log.map((r) => (
                <tr key={r.id}>
                  <td className="num">{r.createdAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</td>
                  <td>{r.supplier ?? "Donnée manquante"}</td>
                  <td>
                    {r.number ? `N° ${r.number}` : "Sans numéro"}
                    <span className="block text-xs text-muted">du {day(r.invoiceDate)}</span>
                  </td>
                  <td className="num text-right">
                    {r.amountTtc ? formatEUR(Money.of(r.amountTtc)) : "Donnée manquante"}
                  </td>
                  <td>
                    {r.status === "historique" ? <span className="text-muted">Date non retenue</span> : day(r.paidOn)}
                    <span className="block text-xs text-muted">{PAID_VIA_LABELS[r.paidVia]}</span>
                  </td>
                  <td>
                    <Badge tone={r.status === "en_file" && r.mailStatus === "echec" ? "danger" : STATUS_TONE[r.status]}>
                      {r.status === "en_file"
                        ? r.mailStatus === "envoye"
                          ? "E-mail envoyé"
                          : r.mailStatus === "echec"
                            ? "Envoi en échec"
                            : "En cours d'envoi"
                        : NOTICE_STATUS_LABELS[r.status]}
                    </Badge>
                    {r.to && <span className="block text-xs text-muted">{r.to}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
        ) : (
          <EmptyState title="Aucune facture payée vue pour l'instant">
            {settings.enabled
              ? "Les factures payées apparaîtront ici à la prochaine lecture de Pennylane."
              : "Activez l'envoi pour commencer."}
          </EmptyState>
        )}
      </Card>
    </>
  );
}
