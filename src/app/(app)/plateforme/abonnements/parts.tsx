import type { ReactNode } from "react";
import Link from "next/link";
import { PER_PAGE } from "@/lib/billing/invoice-list";
import type { BillingState } from "@/lib/billing/state";
import { REFUSALS } from "@/lib/services/billing/collections";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { Pager } from "@/components/ui/pager";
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

/** Recherche dans une liste : elle revient à la première page, à hauteur de la liste (`anchor`), sans remonter tout l'écran. */
export function ListSearch({
  q,
  label,
  placeholder,
  anchor,
  hidden = {},
}: {
  q: string;
  label: string;
  placeholder: string;
  anchor: string;
  hidden?: Record<string, string>;
}) {
  return (
    <form method="get" action={`#${anchor}`} className="mb-4 flex gap-2" role="search">
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <Input
        name="q"
        type="search"
        defaultValue={q}
        maxLength={100}
        aria-label={label}
        placeholder={placeholder}
        className="min-w-0 flex-1"
      />
      <button type="submit" className={`${buttonClass("secondary", "sm")} h-10 shrink-0 pointer-coarse:h-11`}>
        Rechercher
      </button>
    </form>
  );
}

/** Repère de la carte qui porte la liste de factures. */
export const INVOICES = "factures";

/** Recherche d'une facture : seulement quand la liste dépasse une page. */
export function InvoiceSearch({ q, count }: { q: string; count: number }) {
  if (count <= PER_PAGE && !q) return null;
  return <ListSearch q={q} label="Rechercher une facture" placeholder="Client ou montant" anchor={INVOICES} />;
}

/** Pages d'une liste de factures, avec la recherche en cours. */
export function InvoicePager({ path, q, page, pages }: { path: string; q: string; page: number; pages: number }) {
  if (pages <= 1) return null;
  const href = (n: number) => {
    const u = new URLSearchParams({ ...(q && { q }), ...(n > 1 && { page: String(n) }) }).toString();
    return `${path}${u ? `?${u}` : ""}#${INVOICES}`;
  };
  return <Pager page={page} pages={pages} href={href} label="Pages des factures" className="mt-3" />;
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
