"use client";
import { deNom, queNom } from "@/lib/format/lieu";
import { useId } from "react";
import { LogIn } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Input } from "@/components/ui/primitives";
import { startAssistanceAction } from "./actions";
import { AdminDialog } from "./admin-dialog";

/**
 * « Se connecter » sur le compte d'un client (assistance, 2 h, journalisée). Le motif est obligatoire (AD-14, audit cyber
 * CY-09) : il est demandé dans une petite fenêtre, avec le même contrôle que le service (5 caractères au moins), au lieu
 * d'un champ « Motif » sur chaque ligne qui laissait partir le bouton sans motif et finissait en erreur.
 */
export function AssistButton({
  organizationId,
  clientName,
  userId,
  accountName,
  className,
  iconOnly = false,
}: {
  organizationId: string;
  clientName: string;
  /** Compte précis à ouvrir ; sinon celui du propriétaire. */
  userId?: string;
  accountName?: string;
  className: string;
  iconOnly?: boolean;
}) {
  // La liste des clients a une version téléphone et une version tableau : le même numéro y était deux fois (C14-119).
  const key = useId();
  const who = accountName ? `${accountName} (${clientName})` : clientName;
  return (
    <AdminDialog
      id={`assist-${key}`}
      title={`Se connecter · ${who}`}
      triggerClass={className}
      triggerLabel={`Se connecter en tant ${queNom(who)}`}
      trigger={
        <>
          <LogIn className="h-4 w-4 shrink-0" aria-hidden />
          {!iconOnly && "Se connecter"}
        </>
      }
    >
      <ActionForm
        action={startAssistanceAction}
        hidden={{ organizationId, ...(userId ? { userId } : {}) }}
        pending="Connexion…"
        buttonClass="inline-flex h-10 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong disabled:opacity-50"
        submit={
          <>
            <LogIn className="h-4 w-4" aria-hidden />
            Ouvrir le compte
          </>
        }
      >
        <p className="text-muted">
          Vous ouvrez le compte {accountName ? deNom(accountName) : "du propriétaire"} pendant 2 heures au plus. Le
          motif est écrit au journal du restaurant.
        </p>
        <label htmlFor={`motif-${key}`} className="mb-1 block text-xs font-medium text-muted">
          Motif de l&apos;assistance (obligatoire)
        </label>
        <Input
          id={`motif-${key}`}
          name="reason"
          required
          minLength={5}
          maxLength={200}
          placeholder="Ex. : appel du gérant, planning bloqué"
          className="h-10 w-full"
          data-assistance-reason
        />
      </ActionForm>
    </AdminDialog>
  );
}
