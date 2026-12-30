"use client";
import { copyText } from "@/components/ui/copy-text";
import { useState } from "react";
import { findForbiddenWords } from "@/lib/reputation/words";

/**
 * Réponse à relire : copiée puis collée sur la plateforme ; enregistrée ensuite comme publiée. Les mots interdits (règles de
 * réponse) sont repérés en direct : la copie est bloquée tant qu'il en reste (le serveur refuse aussi l'enregistrement).
 */
export function ReplyBox({
  initial,
  name,
  forbiddenWords = [],
}: {
  initial: string;
  name: string;
  forbiddenWords?: string[];
}) {
  const [v, setV] = useState(initial);
  const [copied, setCopied] = useState(false);
  const blocked = findForbiddenWords(v, forbiddenWords);
  return (
    <div className="space-y-2">
      <textarea
        dir="auto"
        id="reply"
        name={name}
        aria-label="Votre réponse à l'avis"
        value={v}
        onChange={(e) => {
          setV(e.target.value);
          setCopied(false);
        }}
        aria-describedby={blocked.length ? "reply-blocked" : undefined}
        className="min-h-48 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content"
      />
      {blocked.length > 0 && (
        <div
          id="reply-blocked"
          role="alert"
          className="rounded-tile border border-danger/25 bg-danger/8 px-4 py-3 text-sm text-danger"
          data-forbidden={blocked.join("|")}
        >
          Mot interdit dans le brouillon : « {blocked.join(" », « ")} ». Modifiez le texte.
        </div>
      )}
      <button
        type="button"
        disabled={blocked.length > 0}
        className="inline-flex h-11 items-center justify-center rounded-btn border border-border px-3 text-sm font-semibold bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50 lg:h-9"
        onClick={() => {
          void copyText(v, null).then(setCopied);
        }}
      >
        {copied ? "Copiée" : "Copier la réponse"}
      </button>
    </div>
  );
}
