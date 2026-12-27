/** Plan de nettoyage : les boutons d'une zone ou d'un poste. */
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { ChevronDown, ChevronUp } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { archiveCleaningAction, deleteCleaningAction, moveCleaningAction } from "../../actions";

const iconBtn =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-btn text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 disabled:hover:bg-transparent";
const textBtn = "inline-flex h-8 shrink-0 items-center rounded-btn px-2.5 text-xs font-semibold";

/** Monter, descendre, modifier, supprimer (ou réactiver un élément retiré) : une rangée de boutons par zone et par poste. */
export function Controls({
  kind,
  id,
  name,
  archived,
  first,
  last,
  editHref,
}: {
  kind: "zone" | "task";
  id: string;
  name: string;
  archived: boolean;
  first: boolean;
  last: boolean;
  editHref: string;
}) {
  if (archived) {
    return (
      <form action={archiveCleaningAction} className="inline">
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="archived" value="0" />
        <button type="submit" className={`${textBtn} text-muted hover:bg-surface-2 hover:text-fg`}>
          Réactiver
        </button>
      </form>
    );
  }
  return (
    // Au téléphone, les boutons d'une zone passent toujours sous son nom : à côté d'un nom court, dessous sinon (C01-252).
    <span
      className={`inline-flex items-center gap-0.5 max-sm:-ml-2.5 ${kind === "zone" ? "max-sm:w-full" : ""}`}
      data-plan-controls={name}
    >
      <form action={moveCleaningAction}>
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="dir" value="up" />
        <button type="submit" disabled={first} aria-label={`Monter ${name}`} className={iconBtn}>
          <ChevronUp className="h-4 w-4" />
        </button>
      </form>
      <form action={moveCleaningAction}>
        <FormPending />
        <input type="hidden" name="kind" value={kind} />
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="dir" value="down" />
        <button type="submit" disabled={last} aria-label={`Descendre ${name}`} className={iconBtn}>
          <ChevronDown className="h-4 w-4" />
        </button>
      </form>
      <Link href={editHref} aria-label={`Modifier ${name}`} className={`${textBtn} text-accent hover:bg-accent-soft`}>
        Modifier
      </Link>
      <ActionForm
        action={deleteCleaningAction}
        hidden={{ kind, id }}
        className="flex flex-col space-y-0"
        submit="Supprimer"
        quoi={name}
        pending="…"
        confirm={
          kind === "zone"
            ? `Supprimer la zone « ${name} » et ses postes ? Les passages déjà enregistrés restent au registre.`
            : `Supprimer « ${name} » ? Les passages déjà enregistrés restent au registre.`
        }
        buttonClass={`${textBtn} text-danger hover:bg-danger/10 disabled:opacity-50`}
      />
    </span>
  );
}
