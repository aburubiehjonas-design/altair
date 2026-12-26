import type { ReactNode } from "react";
import Link from "next/link";
import type { BillingState } from "@/lib/billing/state";
import { REFUSALS } from "@/lib/services/billing/collections";
import { ActionForm } from "@/components/ui/action-form";
import { Label, Select } from "@/components/ui/primitives";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { cancelInvoiceAction, reportRefusalAction } from "./actions";

export const smallButton =
  "inline-flex min-h-10 pointer-coarse:min-h-11 items-center justify-center gap-2 rounded-btn border border-border px-3 text-sm font-medium hover:bg-surface-2";

export const STATE: Record<BillingState["kind"], { label: string; tone: "success" | "info" | "warning" | "danger" }> = {
  gratuit: { label: "Période gratuite", tone: "info" },
  abonne: { label: "Abonné", tone: "success" },
  impaye: { label: "À compléter", tone: "warning" },
  coupe: { label: "Accès fermé", tone: "danger" },
};

export function Tiles({ items }: { items: [string, ReactNode, string][] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-3">
      {items.map(([label, value, hint]) => (
        <li key={label} className="rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3">
          <span className="block text-xs text-muted">{label}</span>
          <span className="num mt-0.5 block text-2xl font-semibold text-fg">{value}</span>
          <span className="block text-xs text-muted">{hint}</span>
        </li>
      ))}
    </ul>
  );
}

/** Nom du client facturé, avec un lien vers sa fiche tant que son compte existe (C14-169). */
export function MemberName({ name, id }: { name: string; id: string | null }) {
  if (!id) return name;
  return (
    <Link href={`/plateforme/${id}`} className="inline-flex min-h-6 items-center text-accent hover:underline">
      {name}
    </Link>
  );
}

export function RefusalDialog({ id, number }: { id: string; number: string }) {
  return (
    <AdminDialog
      id={`refus-${id}`}
      title={`Prélèvement refusé : ${number}`}
      triggerClass={smallButton}
      trigger="Signaler un refus"
      triggerLabel={`Signaler un refus : ${number}`}
    >
      <ActionForm action={reportRefusalAction} hidden={{ id }} submit="Enregistrer le refus" pending="…">
        <Label htmlFor={`raison-${id}`}>Raison donnée par la banque</Label>
        <Select id={`raison-${id}`} name="reason" required defaultValue="">
          <option value="" disabled>
            Choisir
          </option>
          {Object.entries(REFUSALS).map(([k, r]) => (
            <option key={k} value={k}>
              {r.label}
            </option>
          ))}
        </Select>
        <p className="text-meta text-muted">
          Le membre doit alors payer par virement. Son accès se ferme au début du mois concerné, ou tout de suite si ce
          mois a commencé.
        </p>
      </ActionForm>
    </AdminDialog>
  );
}

export function CreditDialog({ id, number }: { id: string; number: string }) {
  return (
    <AdminDialog
      id={`avoir-${id}`}
      title={`Annuler ${number}`}
      triggerClass={smallButton}
      trigger="Annuler par un avoir"
      triggerLabel={`Annuler par un avoir : ${number}`}
    >
      <ActionForm action={cancelInvoiceAction} hidden={{ id }} submit="Créer l'avoir" pending="…">
        <p className="text-meta text-muted">
          La facture n&apos;est jamais effacée : un avoir du même montant l&apos;annule, et le membre le reçoit par
          e-mail. Ce geste ne se défait pas.
        </p>
        <AdminCodeField id={`code-avoir-${id}`} />
      </ActionForm>
    </AdminDialog>
  );
}
