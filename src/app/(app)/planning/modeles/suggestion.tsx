"use client";
import { useActionState } from "react";
import { saveTemplateAction, type ActionState } from "../actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const init: ActionState = { status: "idle", message: null, fieldErrors: {} };

/** « Garder » une suggestion : elle devient un shift prédéfini (rien n'est créé sans ce clic). */
export function SuggestionButton({
  c,
  s,
}: {
  c: { establishmentId: string };
  s: { name: string; team: string; startTime: string; endTime: string; breakMinutes: number; tag: string | null };
}) {
  const [st, a, p] = useActionState(sansCoupure(saveTemplateAction), init);
  if (st.status === "success")
    return (
      <span role="status" className="text-xs text-success">
        Ajouté
      </span>
    );
  return (
    <form action={a} className="ml-auto">
      <input type="hidden" name="establishmentId" value={c.establishmentId} />
      <input type="hidden" name="name" value={s.name.slice(0, 40)} />
      <input type="hidden" name="team" value={s.team} />
      <input type="hidden" name="startTime" value={s.startTime} />
      <input type="hidden" name="endTime" value={s.endTime} />
      <input type="hidden" name="breakMinutes" value={String(s.breakMinutes)} />
      <input type="hidden" name="tag" value={s.tag ?? ""} />
      <button
        type="submit"
        disabled={p}
        aria-label={`Garder : ${s.name}, ${s.startTime} à ${s.endTime}`}
        className="inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"
      >
        Garder
      </button>
      {st.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {st.message}
        </span>
      )}
    </form>
  );
}
