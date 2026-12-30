"use client";
import { useActionState } from "react";
import { SendHorizontal } from "lucide-react";
import { IDLE } from "@/components/ui/action-form";
import { CopyButton } from "@/components/ui/copy-button";
import { ShareButton } from "@/components/ui/share-button";
import { deNom } from "@/lib/format/lieu";
import { grantAccessAction } from "./space-actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

/** Envoie l'invitation (accès Mon planning, celui que la fiche propose d'abord) depuis la liste Équipe (C11-176). */
export function InviteButton({ employeeId, name, envoyee }: { employeeId: string; name: string; envoyee: boolean }) {
  const [s, action, pending] = useActionState(sansCoupure(grantAccessAction, { uneFois: true }), IDLE);
  if (s.status === "success")
    return (
      <span role="status" className="inline-flex flex-col gap-1">
        {/* Sans boîte d'envoi rien ne part : « Envoyée » faisait croire le contraire (tour 232). */}
        <span className="max-w-56 text-xs font-medium text-success">{s.message}</span>
        {s.link && (
          <span className="inline-flex flex-wrap gap-1.5" data-invite-link>
            <ShareButton
              url={s.link}
              className="h-11 rounded-lg bg-accent px-3 text-xs font-semibold text-white lg:h-7"
            />
            <CopyButton text={s.link} label={`Copier le lien ${deNom(name)}`} />
          </span>
        )}
      </span>
    );
  if (envoyee) return null;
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
