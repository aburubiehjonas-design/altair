"use client";
import { useState } from "react";
import { findForbiddenWords } from "@/lib/reputation/words";

/**
 * Réponse à relire : copiée puis collée sur la plateforme ; enregistrée ensuite comme publiée. Les mots interdits (règles de
 * réponse) sont repérés en direct : la copie est bloquée tant qu'il en reste (le serveur refuse aussi l'enregistrement).
 */
export function ReplyBox({ initial, name, forbiddenWords = [] }: { initial: string; name: string; forbiddenWords?: string[] }) {
  const [v, setV] = useState(initial);
  const [copied, setCopied] = useState(false);
  const blocked = findForbiddenWords(v, forbiddenWords);
  return (
    <div className="space-y-2">
      <textarea id="reply" name={name} value={v} onChange={(e) => { setV(e.target.value); setCopied(false); }} aria-describedby={blocked.length ? "reply-blocked" : undefined}
        className="min-h-48 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm" />
      {blocked.length > 0 && (
        <div id="reply-blocked" role="alert" className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger" data-forbidden={blocked.join("|")}>
          Mot interdit dans le brouillon : « {blocked.join(" », « ")} ». Modifiez le texte.
        </div>
      )}
      <button type="button" disabled={blocked.length > 0} className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-sm hover:border-accent disabled:opacity-50 lg:h-9"
        onClick={() => { void navigator.clipboard?.writeText(v).then(() => setCopied(true)); }}>{copied ? "Copiée" : "Copier la réponse"}</button>
    </div>
  );
}
