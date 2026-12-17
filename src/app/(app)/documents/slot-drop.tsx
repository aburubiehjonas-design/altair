"use client";
import { useActionState, useRef, useState, useTransition } from "react";
import { Upload } from "lucide-react";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { depositChecklistAction } from "./actions";

/**
 * Zone de dépôt d'une ligne de « Pièces de l'établissement » : glisser le fichier dessus ou toucher pour le choisir.
 * L'envoi part tout seul ; l'échéance est lue dans le PDF quand elle y est écrite, ou saisie ici avant le dépôt.
 */
export function SlotDrop({
  establishmentId,
  slot,
  label,
  filled,
}: {
  establishmentId: string;
  slot: string;
  label: string;
  filled: boolean;
}) {
  const [state, action] = useActionState<FormState, FormData>(depositChecklistAction, IDLE);
  const [pending, start] = useTransition();
  const [over, setOver] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const send = () => {
    if (form.current && input.current?.files?.length) start(() => action(new FormData(form.current!)));
  };
  return (
    <form
      ref={form}
      className="w-full sm:w-64"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="slot" value={slot} />
      <label
        className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed px-3 py-2 text-xs font-medium transition-colors ${over ? "border-accent bg-accent-soft" : "border-border-strong bg-surface/60 hover:border-accent"} ${pending ? "opacity-60" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (input.current && e.dataTransfer.files.length) {
            input.current.files = e.dataTransfer.files;
            send();
          }
        }}
      >
        <Upload className="h-4 w-4" aria-hidden />
        <span>{pending ? "Envoi…" : filled ? "Déposer la nouvelle version" : "Déposer le fichier"}</span>
        <input
          ref={input}
          type="file"
          name="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label={`Fichier : ${label}`}
          onChange={send}
          disabled={pending}
        />
      </label>
      <details className="mt-1 text-xs text-muted">
        <summary className="cursor-pointer">Indiquer l&apos;échéance avant le dépôt</summary>
        <input
          type="date"
          name="expiresOn"
          aria-label={`Échéance : ${label}`}
          className="mt-1 h-8 w-full rounded-btn border border-border px-2 text-xs text-fg"
        />
      </details>
      <div aria-live="polite">
        {state.message && (
          <p className={`mt-1 text-xs ${state.status === "error" ? "text-danger" : "text-success"}`} data-slot-message>
            {state.message}
          </p>
        )}
      </div>
    </form>
  );
}
