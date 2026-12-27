"use client";
import { checkFileSize } from "@/lib/web/file-size";
import { useActionState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/primitives";
import { importAction, type ImportResult } from "../actions";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { pluriel } from "@/lib/format/pluriel";
import { sansCoupure } from "@/lib/web/coupure-reseau";

export function ImportForm({
  accounts,
  establishmentId,
}: {
  accounts: { id: string; name: string }[];
  establishmentId: string;
}) {
  const [s, action, pending] = useActionState(sansCoupure(importAction), {
    status: "idle",
    message: null,
  } as ImportResult);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <label className="block text-meta font-medium text-fg">
        Compte
        <select
          name="accountId"
          required
          defaultValue={accounts[0]?.id}
          className="mt-1.5 block h-12 w-full rounded-btn border border-border px-3 text-base font-normal text-fg shadow-xs lg:h-10 lg:text-sm"
        >
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-meta font-medium text-fg">
        Relevé (CSV ou OFX)
        <input
          type="file"
          name="file"
          required
          accept=".csv,.txt,.ofx,.qfx,text/csv"
          onChange={(e) => checkFileSize(e.currentTarget)}
          className="mt-1.5 block w-full cursor-pointer rounded-xl border border-dashed border-border-strong bg-surface-2/60 p-4 text-sm text-muted hover:border-accent file:mr-3 file:h-9 file:cursor-pointer file:rounded-btn file:border file:border-solid file:border-border file:bg-surface file:px-3 file:text-meta file:font-semibold file:text-fg file:shadow-xs"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-12 w-full items-center justify-center rounded-btn bg-accent font-semibold text-white shadow-accent hover:bg-accent-strong px-4 text-sm disabled:opacity-50 sm:w-auto lg:h-10"
      >
        {pending ? "Import en cours…" : "Importer le relevé"}
      </button>
      <div aria-live="polite" className="space-y-2">
        {s.message && (
          <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message}>
            {s.status === "success" && s.detail && (
              <>
                {pluriel(s.detail.categorized, "classée")} automatiquement, {pluriel(s.detail.matched, "rapprochée")}{" "}
                d&apos;une facture fournisseur.{" "}
                <Link href={`/banque/operations?e=${establishmentId}&c=a_classer`} className="text-accent underline">
                  Classer les autres
                </Link>
              </>
            )}
          </Alert>
        )}
        {!!s.detail?.maybeTwice && (
          <Alert
            tone="warning"
            title={`${pluriel(s.detail.maybeTwice, "opération")} sans doute comptées deux fois`}
            data-maybe-twice
          >
            Les mêmes montants sont déjà là, à 1 à 3 jours près, dans un relevé de l&apos;autre format (CSV ou OFX). Si
            c&apos;est le même compte et la même période, supprimez l&apos;un des deux dans « Relevés importés ».
          </Alert>
        )}
        {s.detail?.bankGap && (
          <Alert tone="warning" title="Le solde ne tombe pas juste">
            {s.detail.bankGap} Il manque sans doute un relevé, ou le solde de départ du compte est à corriger dans{" "}
            <Link href={`/banque/comptes?e=${establishmentId}`} className="text-accent underline">
              Comptes
            </Link>
            .
          </Alert>
        )}
        {s.detail && s.detail.errors.length > 0 && (
          <ul className="max-h-48 overflow-auto rounded-xl border border-warning/25 bg-warning/8 p-3 text-xs">
            {s.detail.errors.map((e, i) => (
              <li key={i}>
                Ligne {e.line} : {e.message}
              </li>
            ))}
          </ul>
        )}
      </div>
    </form>
  );
}
