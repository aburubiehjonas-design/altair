"use client";
import { useActionState, useEffect, useRef } from "react";
import { SendHorizontal } from "lucide-react";
import { sendMessageAction } from "./actions";
import { IDLE } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

/** Zone de saisie : Entrée envoie, Maj+Entrée va à la ligne ; vidée après envoi. */
export function Composer({ conversationId }: { conversationId: string }) {
  const [s, a, p] = useActionState(sendMessageAction, IDLE);
  const aSubmit = useKeptSubmit(s, a);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (s.status === "success") { ref.current?.reset(); ref.current?.querySelector("textarea")?.focus(); } }, [s]);
  useEffect(() => { window.scrollTo({ top: document.body.scrollHeight }); }, []);
  return (
    <form ref={ref} action={a} onSubmit={aSubmit} className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] mt-4 lg:bottom-4">
      <input type="hidden" name="conversationId" value={conversationId} />
      <div className="flex items-end gap-2 rounded-2xl border border-border bg-surface p-2 shadow-float">
        <label htmlFor="body" className="sr-only">Votre message</label>
        <textarea id="body" name="body" rows={1} maxLength={2000} required placeholder="Écrire un message…"
          className="max-h-40 min-h-10 flex-1 resize-y rounded-[10px] bg-transparent px-2 py-2 text-sm text-fg"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" disabled={p} aria-label="Envoyer" className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] bg-accent text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"><SendHorizontal className="h-4 w-4" /></button>
      </div>
      {s.status === "error" && <p role="alert" className="mt-1 text-xs text-danger">{s.message}</p>}
    </form>
  );
}
