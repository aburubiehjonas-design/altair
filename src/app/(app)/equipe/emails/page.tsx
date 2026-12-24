import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import {
  PLATFORM_FALLBACK_NEW_DAYS,
  PLATFORM_FALLBACK_NEW_PER_DAY,
  PLATFORM_FALLBACK_PER_DAY,
  PLATFORM_FALLBACK_PER_HOUR,
  canResend,
  getMailSettings,
  recentMails,
  teamMailConfig,
} from "@/lib/services/core/mail";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle, Input, Label, PageHeader } from "@/components/ui/primitives";
import { disconnectMailAction, retryMailAction, saveMailAction, testMailAction } from "./actions";

export const metadata: Metadata = { title: "E-mails et signature" };

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" }> = {
  connected: { label: "Connecté", tone: "success" },
  pending_verification: { label: "À tester", tone: "warning" },
  error: { label: "En erreur", tone: "danger" },
  not_configured: { label: "Non configuré", tone: "neutral" },
  disabled: { label: "Désactivé", tone: "neutral" },
};
const KIND: Record<string, string> = {
  test: "Test",
  invitation: "Invitation",
  planning: "Planning",
  absence_demande: "Demande d'absence",
  absence_reponse: "Réponse absence",
  echange_shift: "Échange de shift (fonction retirée)",
  signature_demande: "Document à signer",
  signature_code: "Code de signature",
  signature_faite: "Document signé",
  signature_refus: "Signature refusée",
  devis: "Devis",
  devis_accepte: "Devis accepté",
  avis_alerte: "Alerte avis client",
  devis_refuse: "Devis refusé",
  rapport: "Rapport de gestion",
  campagne: "Campagne",
  campagne_test: "Campagne (test)",
  inscription: "Inscription (plateforme)",
  inscription_existant: "Inscription : adresse déjà inscrite",
  mot_de_passe_plateforme: "Nouveau mot de passe (plateforme)",
};
const OUT: Record<string, { label: string; tone: "success" | "warning" | "danger" }> = {
  envoye: { label: "Envoyé", tone: "success" },
  en_attente: { label: "En attente", tone: "warning" },
  echec: { label: "Échec", tone: "danger" },
};
const when = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });

export default async function MailSettingsPage() {
  const s = await requirePage("team.view");
  const canEdit = hasPermission(s.ctx, "connect.manage") && (await coversAllEstablishments(s.ctx));
  const m = await getMailSettings(s.ctx);
  const mails = canEdit ? await recentMails(s.ctx) : [];
  const st = STATUS[m.status] ?? STATUS.not_configured!;
  // Boîte ALTAIR en secours (v0.323) : utilisée tant que le restaurant n'a pas relié sa boîte Gmail.
  const fallback =
    m.status !== "connected" ? (await teamMailConfig(s.ctx.organizationId))?.via === "plateforme" : false;
  const now = new Date();
  const resendable = m.status === "connected" ? mails.filter((x) => canResend(x, now)).length : 0;
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="E-mails et signature"
        description="ALTAIR envoie les invitations, les plannings publiés, les réponses aux demandes d'absence et les documents à signer depuis votre boîte Gmail."
        actions={
          <Link
            href="/equipe"
            className="inline-flex max-sm:hidden h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Retour à l&apos;équipe
          </Link>
        }
      />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardTitle hint={m.verifiedAt ? `Dernier test réussi : ${when(m.verifiedAt)}` : undefined}>
            Boîte d&apos;envoi Gmail{" "}
            <Badge tone={st.tone} className="ml-2">
              {st.label}
            </Badge>
          </CardTitle>
          {m.lastError && (
            <div className="mb-3">
              <Alert tone="danger" title={m.lastError} />
            </div>
          )}
          {fallback && (
            <div className="mb-3">
              <Alert tone="info" title="En attendant, ALTAIR envoie pour vous.">
                Sans boîte Gmail reliée, les plannings, documents et périodes à signer, invitations et bons de commande
                partent de la boîte d&apos;envoi ALTAIR, au nom du restaurant (« via ALTAIR »), dans la limite de{" "}
                {PLATFORM_FALLBACK_PER_HOUR} e-mails par heure et {PLATFORM_FALLBACK_PER_DAY} par jour (
                {PLATFORM_FALLBACK_NEW_PER_DAY} par jour les {PLATFORM_FALLBACK_NEW_DAYS} premiers jours). Les salariés
                ne peuvent pas y répondre : reliez votre boîte pour qu&apos;ils puissent vous écrire directement.
              </Alert>
            </div>
          )}
          {canEdit ? (
            <>
              <ActionForm action={saveMailAction} submit="Enregistrer et tester" pending="Connexion à Gmail…">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <Label htmlFor="ml-address" required>
                      Adresse Gmail
                    </Label>
                    <Input
                      id="ml-address"
                      name="address"
                      type="email"
                      required
                      defaultValue={m.address}
                      placeholder="votre.restaurant@gmail.com"
                      autoComplete="off"
                    />
                  </div>
                  <div>
                    <Label htmlFor="ml-sender" required>
                      Nom de l&apos;expéditeur
                    </Label>
                    <Input
                      id="ml-sender"
                      name="senderName"
                      required
                      defaultValue={m.senderName}
                      placeholder="Le nom de votre restaurant"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Label htmlFor="ml-password" required={!m.hasPassword}>
                      Mot de passe d&apos;application Google (16 lettres)
                    </Label>
                    <Input
                      id="ml-password"
                      name="appPassword"
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      placeholder={m.hasPassword ? "Enregistré : laissez vide pour le garder" : "xxxx xxxx xxxx xxxx"}
                    />
                  </div>
                </div>
              </ActionForm>
              <ol className="mt-4 list-decimal space-y-1 pl-5 text-xs text-muted">
                <li>
                  Sur le compte Google de cette adresse, activez la validation en deux étapes (myaccount.google.com ›
                  Sécurité).
                </li>
                <li>
                  Créez un mot de passe d&apos;application nommé « ALTAIR » sur myaccount.google.com/apppasswords.
                </li>
                <li>
                  Collez les 16 lettres ici. Elles sont chiffrées et ne s&apos;affichent plus jamais. Ne les envoyez à
                  personne, ni par message ni par e-mail.
                </li>
              </ol>
              {m.hasPassword && (
                <div className="mt-4 flex flex-wrap gap-3 border-t border-border pt-4">
                  <ActionForm
                    action={testMailAction}
                    submit="Envoyer un e-mail de test"
                    pending="Envoi…"
                    className="space-y-2"
                    buttonClass="h-10 rounded-btn border border-border px-3 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                  />
                  <ActionForm
                    action={disconnectMailAction}
                    submit="Désactiver l'envoi"
                    pending="…"
                    className="space-y-2"
                    confirm="Arrêter l'envoi d'e-mails et effacer le mot de passe enregistré ?"
                    buttonClass="h-10 rounded-btn border border-border bg-surface px-3 text-sm font-semibold text-danger shadow-xs hover:border-danger"
                  />
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted">
              {m.address
                ? `Les e-mails partent de ${m.address}.`
                : "Seul le propriétaire du compte peut configurer l'envoi."}
            </p>
          )}
        </Card>

        <Card>
          <CardTitle>Ce qui est envoyé</CardTitle>
          <ul className="space-y-2 text-sm">
            <li>
              <strong>Invitation</strong> : le lien pour créer son mot de passe, quand vous ouvrez l&apos;accès
              d&apos;un salarié.
            </li>
            <li>
              <strong>Planning</strong> : à chaque publication, chaque salarié reçoit ses horaires de la semaine («
              Planning modifié » si vous republiez).
            </li>
            <li>
              <strong>Absences</strong> : vous recevez chaque demande ; le salarié reçoit votre réponse.
            </li>
            <li>
              <strong>Signature électronique</strong> : le salarié reçoit le document à signer, puis un code à usage
              unique ; vous recevez tous les deux l&apos;exemplaire signé avec son certificat.
            </li>
          </ul>
          <p className="mt-3 text-xs text-muted">
            Les e-mails ne contiennent ni numéro de sécurité sociale, ni IBAN, ni salaire. Gmail limite l&apos;envoi à
            environ 500 e-mails par jour.
          </p>
        </Card>
      </div>

      {canEdit && (
        <Card className="mt-6">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <CardTitle hint="Après une erreur, ALTAIR réessaie tout seul : 5 essais en tout, espacés de 5 min, 15 min, 1 h puis 4 h.">
              Derniers e-mails
            </CardTitle>
            {resendable > 1 && (
              <ActionForm
                action={retryMailAction}
                submit={`Renvoyer les ${resendable} e-mails en échec`}
                pending="Envoi…"
                className="space-y-1"
                buttonClass="h-8 rounded-btn border border-border px-3 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
              />
            )}
          </div>
          {mails.length ? (
            <ul className="divide-y divide-border">
              {mails.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="text-xs text-muted">
                      {when(x.createdAt)} · {KIND[x.kind] ?? x.kind}
                    </span>
                    <span className="block truncate">
                      {x.to} · {x.subject}
                    </span>
                    {x.lastError && x.status !== "envoye" && (
                      <span className="block text-xs text-danger">{x.lastError}</span>
                    )}
                    {x.status === "en_attente" && x.nextAttemptAt && (
                      <span className="block text-xs text-muted" data-next-attempt>
                        Essai {x.attempts + 1} sur 5 vers {when(x.nextAttemptAt)}
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {m.status === "connected" && canResend(x, now) && (
                      <span data-mail-retry>
                        <ActionForm
                          action={retryMailAction}
                          submit="Renvoyer"
                          pending="…"
                          hidden={{ id: x.id }}
                          className="space-y-1"
                          buttonClass="h-7 rounded-lg border border-border px-2 text-xs bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                        />
                      </span>
                    )}
                    <Badge tone={OUT[x.status]?.tone ?? "warning"}>{OUT[x.status]?.label ?? x.status}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Aucun e-mail pour l&apos;instant.</p>
          )}
        </Card>
      )}
    </>
  );
}
