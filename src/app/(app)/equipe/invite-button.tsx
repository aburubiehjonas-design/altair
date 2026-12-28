"use client";
import { useActionState } from "react";
import { SendHorizontal } from "lucide-react";
import { IDLE } from "@/components/ui/action-form";
import { grantAccessAction } from "./space-actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

/** Envoie l'invitation (accès Mon planning, celui que la fiche propose d'abord) depuis la liste Équipe (C11-176). */
export function InviteButton({ employeeId, name }: { employeeId: string; name: string }) {
  const [s, action, pending] = useActionState(sansCoupure(grantAccessAction), IDLE);
  if (s.status === "success")
    return (
      <span role="status" className="inline-flex flex-col gap-1">
        <span className="text-xs font-medium text-success">Envoyée</span>
        {s.link && (
          <input
            readOnly
            value={s.link}
            aria-label={`Lien d'invitation pour ${name}`}
            title={s.message ?? undefined}
            onFocus={(e) => e.currentTarget.select()}
            className="h-7 w-40 rounded-lg border border-border px-2 font-mono text-xs text-fg"
          />
        )}
      </span>
    );
  return (
    <form action={action} className="inline-flex items-center gap-1.5">
      <input type="hidden" name="employeeId" value={employeeId} />
      <input type="hidden" name="parts" value="planning" />
      <button
        type="submit"
        disabled={pending}
        title="Envoyer l'invitation à Mon planning"
        aria-label={`Envoyer l'invitation à ${name}`}
        className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-accent disabled:opacity-50"
      >
        <SendHorizontal className="h-4 w-4" aria-hidden />
      </button>
      {s.status === "error" && (
        <span className="max-w-40 text-xs text-danger" role="alert">
          {s.message}
        </span>
      )}
    </form>
  );
}
