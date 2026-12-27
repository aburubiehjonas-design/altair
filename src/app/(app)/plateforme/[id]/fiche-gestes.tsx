import Link from "next/link";
import { Ban, Trash2 } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Input } from "@/components/ui/primitives";
import { cancelClientDeletionAction, reactivateOrganizationAction, suspendOrganizationAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { dateFr } from "../tabs";
import type { FicheClient } from "./fiche-donnees";

const sideButton =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong disabled:opacity-50";

/** Suspendre, réactiver, annuler un effacement, supprimer : le code de l'application est demandé. */
export function GestesSensibles({ c, protectedOrg }: Pick<FicheClient, "c" | "protectedOrg">) {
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
