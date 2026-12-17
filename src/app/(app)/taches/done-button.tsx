"use client";
import { useActionState, useState } from "react";
import { Camera, Check } from "lucide-react";
import { completeTaskAction } from "./actions";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };

/** Gros bouton « Fait » ; le commentaire est facultatif. */
export function DoneButton({
  taskId,
  title,
  photoRequired = false,
}: {
  taskId: string;
  title: string;
  photoRequired?: boolean;
}) {
  const [s, action, pending] = useActionState(completeTaskAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [note, setNote] = useState(false);
  return (
    <form action={action} onSubmit={actionSubmit} className="flex shrink-0 flex-col items-end gap-1.5">
      <input type="hidden" name="taskId" value={taskId} />
      {photoRequired && (
        <label className="flex min-h-10 items-center gap-1.5 rounded-btn border border-dashed border-accent bg-accent-soft px-2 text-xs font-medium text-fg">
          <Camera className="h-4 w-4" aria-hidden />
          Photo exigée
          <input
            type="file"
            name="photo"
            required
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            aria-label={`Photo de preuve : ${title}`}
            className="max-w-32 text-xs"
          />
        </label>
      )}
      {note && (
        <input
          name="comment"
          maxLength={500}
          placeholder="Commentaire"
          aria-label={`Commentaire pour ${title}`}
          className="h-10 w-44 rounded-btn border border-border px-3 text-sm text-fg"
        />
      )}
      <div className="flex items-center gap-2">
        {!note && (
          <button type="button" onClick={() => setNote(true)} className="text-xs font-medium text-muted hover:text-fg">
            + note
          </button>
        )}
        <button
          type="submit"
          disabled={pending}
          aria-label={`Marquer « ${title} » comme fait`}
          className="flex h-12 items-center gap-1.5 rounded-btn bg-accent px-4 font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none touch-manipulation"
        >
          <Check className="h-5 w-5" aria-hidden />
          {pending ? "…" : "Fait"}
        </button>
      </div>
      {s.status === "error" && (
        <p role="alert" className="text-xs text-danger">
          {s.message}
        </p>
      )}
    </form>
  );
}
