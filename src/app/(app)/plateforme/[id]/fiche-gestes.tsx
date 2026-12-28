import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { Ban, KeyRound, Trash2 } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Card, CardTitle, Input, Label, Select } from "@/components/ui/primitives";
import {
  cancelClientDeletionAction,
  changeOwnerAction,
  reactivateOrganizationAction,
  suspendOrganizationAction,
} from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { dateFr } from "../tabs";
import type { FicheClient } from "./fiche-donnees";

const sideButton =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong disabled:opacity-50";

/** Suspendre, réactiver, annuler un effacement, supprimer : le code de l'application est demandé. */
export function GestesSensibles({
  c,
  protectedOrg,
  billing,
  usage,
}: Pick<FicheClient, "c" | "protectedOrg" | "billing" | "usage">) {
  return (
    <Card data-gestes-sensibles className="print:hidden">
      <CardTitle
        hint={protectedOrg ? "Compte protégé : ni suspension ni suppression." : "Code de l'application demandé"}
      >
        Gestes sensibles
      </CardTitle>
      <div className="grid gap-2">
        {c.suspendedAt && c.eraseOn && !c.closureByClient ? (
          <p className="text-sm text-muted">Pour le réactiver, annulez d&apos;abord la suppression.</p>
        ) : c.suspendedAt ? (
          <ActionForm
            action={reactivateOrganizationAction}
            hidden={{ organizationId: c.id }}
            submit="Réactiver"
            pending="…"
            confirm={
              c.eraseOn
                ? `Réactiver « ${c.name} » ? Il a demandé la fermeture de son compte : il sera quand même effacé le ${dateFr(c.eraseOn)}, sauf si vous annulez aussi cette fermeture.`
                : `Réactiver « ${c.name} » ?`
            }
            buttonClass={sideButton}
          />
        ) : (
          !protectedOrg && (
            <AdminDialog
              id="suspendre"
              title={`Suspendre « ${c.name} »`}
              triggerClass={sideButton}
              trigger={
                <>
                  <Ban className="h-4 w-4" aria-hidden />
                  Suspendre
                </>
              }
            >
              <ActionForm
                action={suspendOrganizationAction}
                hidden={{ organizationId: c.id }}
                submit="Suspendre"
                pending="…"
                buttonClass="inline-flex h-10 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
              >
                <p className="text-muted">Plus personne ne pourra s&apos;y connecter. Rien n&apos;est supprimé.</p>
                {!!billing?.live.length && (
                  <Alert tone="info" title="Client abonné">
                    Les mois de la suspension ne lui sont pas facturés. Une facture déjà émise reste due et sera
                    prélevée, sauf si vous l&apos;annulez dans Abonnements.
                  </Alert>
                )}
                {usage.upcomingTables > 0 && (
                  <Alert tone="warning" title={`${pluriel(usage.upcomingTables, "réservation")} à venir`}>
                    Ces clients viendront quand même, et le restaurant n&apos;aura plus la liste : prévenez-le avant.
                  </Alert>
                )}
                <label htmlFor="pf-suspend-reason" className="mb-1 block text-xs font-medium text-muted">
                  Motif (facultatif, écrit au journal et dans l&apos;e-mail)
                </label>
                <Input id="pf-suspend-reason" name="reason" maxLength={300} className="h-10 w-full text-sm" />
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="notify" value="1" defaultChecked className="h-4 w-4" />
                  Prévenir le propriétaire par e-mail
                </label>
                <AdminCodeField id="pf-suspend-code" />
              </ActionForm>
            </AdminDialog>
          )
        )}
        {c.eraseOn && (
          <ActionForm
            action={cancelClientDeletionAction}
            hidden={{ organizationId: c.id }}
            submit={c.closureByClient ? "Annuler la fermeture demandée" : "Annuler la suppression"}
            pending="…"
            confirm={
              c.closureByClient
                ? `« ${c.name} » a demandé lui-même la fermeture de son compte. L'annuler seulement s'il vous l'a demandé : son compte et ses données seront gardés.`
                : `Annuler la suppression de « ${c.name} » ? Rien n'a été effacé.`
            }
            buttonClass={sideButton}
          />
        )}
        {!protectedOrg && !c.eraseOn && <ChangerProprietaire c={c} billing={billing} />}
        {!protectedOrg && (
          <Link
            href={`/plateforme/${c.id}/supprimer`}
            className={`${sideButton} border-danger/30 text-danger hover:bg-danger/8`}
          >
            <Trash2 className="h-4 w-4" aria-hidden />
            {c.eraseOn ? "Supprimer définitivement maintenant" : "Supprimer le client"}
          </Link>
        )}
      </div>
    </Card>
  );
}

/** Restaurant vendu, propriétaire parti ou injoignable : la direction passe à un membre déjà connecté (C14-264). */
function ChangerProprietaire({ c, billing }: Pick<FicheClient, "c" | "billing">) {
  const groupes = [...new Set(c.establishments.flatMap((e) => e.groups.map((g) => g.name)))];
  const candidats = c.members.filter((m) => m.role !== "owner" && !m.disabled && m.lastLoginAt);
  return (
    <AdminDialog
      id="proprietaire"
      title="Changer le propriétaire"
      triggerClass={sideButton}
      trigger={
        <>
          <KeyRound className="h-4 w-4" aria-hidden />
          Changer le propriétaire
        </>
      }
    >
      {candidats.length === 0 ? (
        <p className="text-muted">
          Aucun autre membre ne s&apos;est déjà connecté. Si le propriétaire a perdu son adresse e-mail, corrigez-la
          dans{" "}
          <Link href="/plateforme/comptes" className="font-medium text-accent hover:underline">
            Comptes
          </Link>
          .
        </p>
      ) : (
        <ActionForm
          action={changeOwnerAction}
          uneFois
          hidden={{ organizationId: c.id }}
          submit="Changer le propriétaire"
          pending="…"
        >
          <p className="text-muted">
            Pour un restaurant vendu, ou un propriétaire parti ou injoignable. L&apos;ancien devient administrateur, et
            les deux sont prévenus par e-mail. Vérifiez d&apos;abord la demande, par exemple avec un extrait Kbis.
          </p>
          {groupes.length > 0 && (
            <Alert tone="warning" title="Restaurant dans un groupe">
              {groupes.join(", ")} : les gérants du groupe gardent leur accès. Restaurant vendu : retirez-le aussi du
              groupe, dans cette fiche.
            </Alert>
          )}
          {!!billing?.live.length && billing.mandates.length > 0 && (
            <Alert tone="warning" title="Le même compte bancaire reste prélevé">
              {billing.mandates.map((m) => `${m.name}, IBAN ···· ${m.last4}`).join(" ; ")}. Même société : le nouveau
              propriétaire change l&apos;IBAN dans son Administration › Abonnement. Autre société : arrêtez aussi
              l&apos;abonnement dans cette fiche, le repreneur signera le sien.
            </Alert>
          )}
          <div>
            <Label htmlFor="pf-owner" required>
              Nouveau propriétaire
            </Label>
            <Select id="pf-owner" name="userId" required defaultValue="" className="w-full">
              <option value="" disabled>
                Choisir une personne
              </option>
              {candidats.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.displayName} ({m.email})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pf-owner-motif" required>
              Demandé par (qui, comment)
            </Label>
            <Input
              id="pf-owner-motif"
              name="motif"
              required
              minLength={5}
              maxLength={200}
              placeholder="Ex. : le repreneur, Kbis reçu"
            />
          </div>
          <AdminCodeField id="pf-owner-code" />
        </ActionForm>
      )}
    </AdminDialog>
  );
}
