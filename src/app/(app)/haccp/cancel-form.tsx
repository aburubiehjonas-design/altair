"use client";
import type { ReactNode } from "react";
import type { FormState } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useActionGardee } from "@/components/ui/action-gardee";

/** À l'ouverture, le formulaire entier vient à l'écran : en bas de page, « Confirmer » restait sous le bord. */
const montrer = (form: HTMLFormElement | null) => form?.scrollIntoView({ block: "nearest" });

/** Annulation tracée d'un enregistrement HACCP : motif obligatoire, l'enregistrement reste visible. */
export function CancelForm({
  id,
  action,
  label = "Annuler",
  quoi,
}: {
  id: string;
  action: (s: FormState, f: FormData) => Promise<FormState>;
  label?: ReactNode;
  /** Ce qui est annulé, lu par le lecteur d'écran : une liste contient autant de « Annuler » que de lignes. */
  quoi?: string;
}) {
  // La ligne annulée est redessinée aussitôt : sans cela, « Relevé annulé » partait avec le formulaire (tour 102).
  const [s, a, p] = useActionGardee(action);
  const aSubmit = useKeptSubmit(s, a);
  if (s.status === "success")
    return (
      <p role="status" className="text-xs text-success">
        {s.message}
      </p>
    );
  return (
    <LazyDetails
      data-annuler=""
      className="relative text-left"
      summaryClassName="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-end text-xs text-muted hover:text-danger"
      summary={label}
      summaryLabel={quoi && typeof label === "string" ? `${label} : ${quoi}` : undefined}
    >
      {() => (
        <form
          ref={montrer}
          action={a}
          onSubmit={aSubmit}
          className="absolute right-0 z-20 mt-2 scroll-mb-24 scroll-mt-24 flex w-64 max-w-[calc(100vw-2rem)] flex-col gap-2 rounded-xl border border-border bg-surface p-3 shadow-lg"
        >
          {/* R3-02 (tour 3, v0.776) : formulaire ouvert sous le bouton, aligné à droite (il sortait de l'écran du téléphone). */}
          <input type="hidden" name="id" value={id} />
          <input
            name="reason"
            required
            minLength={3}
            maxLength={300}
            placeholder="Motif (ex. erreur de saisie)"
            aria-label="Motif de l'annulation"
            className="h-11 rounded-btn border border-border px-3 text-sm text-fg"
          />
          <button
            type="submit"
            disabled={p}
            className="h-11 rounded-btn bg-danger px-3 text-sm font-semibold text-white shadow-xs hover:brightness-110 disabled:opacity-50"
          >
            {p ? "…" : "Confirmer l'annulation"}
          </button>
          {s.status === "error" && (
            <p className="text-xs text-danger" role="alert">
              {s.message}
            </p>
          )}
        </form>
      )}
    </LazyDetails>
  );
}
