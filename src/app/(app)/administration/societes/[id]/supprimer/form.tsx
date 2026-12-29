"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useState } from "react";
import { deleteCompanyAction, type DeleteCompanyState } from "./actions";
import { Alert, Input, Label } from "@/components/ui/primitives";
import { PasswordInput } from "@/components/ui/password-input";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { pluriel } from "@/lib/format/pluriel";

const init: DeleteCompanyState = { status: "idle", message: null };

/** Confirmation forte : le bouton ne s'active qu'une fois le nom exact de la société retapé. */
export function DeleteCompanyForm({
  id,
  name,
  archived,
  establishments,
}: {
  id: string;
  name: string;
  archived: boolean;
  establishments: number;
}) {
  const [s, a, p] = useActionState(sansCoupure(deleteCompanyAction), init);
  const [typed, setTyped] = useState("");
  const ok = archived && typed.trim() === name.trim();
  return (
    <form
      action={a}
      className="space-y-3"
      onSubmit={(e) => {
        if (!ok) {
          e.preventDefault();
          return;
        }
        confirmSubmit(e, {
          message:
            establishments === 0
              ? `Supprimer définitivement la société « ${name} » et toutes ses données ?`
              : `Supprimer définitivement la société « ${name} », ses ${pluriel(establishments, "établissement")} et toutes leurs données ?`,
          confirmLabel: "Supprimer définitivement",
        });
      }}
    >
      <input type="hidden" name="companyId" value={id} />
      <div>
        <Label htmlFor="del-company-name" required>
          Pour confirmer, retapez le nom de la société : «&nbsp;{name}&nbsp;»
        </Label>
        <Input
          id="del-company-name"
          name="confirmName"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
      </div>
      <div>
        <Label htmlFor="del-company-password" required>
          Votre mot de passe
        </Label>
        <PasswordInput id="del-company-password" name="password" autoComplete="current-password" required />
      </div>
      <button
        type="submit"
        disabled={!ok || p}
        className="inline-flex min-h-10 max-sm:w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
      >
        {p ? "Suppression…" : "Supprimer définitivement la société"}
      </button>
      {archived && !ok && (
        <p className="text-xs text-muted">
          {typed.trim()
            ? "Le nom tapé est différent : recopiez-le exactement."
            : "Tapez le nom pour activer le bouton."}
        </p>
      )}
      {!archived && (
        <p className="text-xs text-muted" data-archive-needed>
          Téléchargez d&apos;abord l&apos;archive (étape 1).
        </p>
      )}
      <div aria-live="polite">{s.message && <Alert tone="danger" title={s.message} />}</div>
    </form>
  );
}
