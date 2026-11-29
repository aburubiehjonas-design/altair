"use client";
import { useState } from "react";

/** Réponse à relire : copiée puis collée sur la plateforme ; enregistrée ensuite comme publiée. */
export function ReplyBox({ initial, name }: { initial: string; name: string }) {
  const [v, setV] = useState(initial);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <textarea id="reply" name={name} value={v} onChange={(e) => { setV(e.target.value); setCopied(false); }} className="min-h-48 w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-base lg:text-sm" />
      <button type="button" className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-sm hover:border-accent lg:h-9"
        onClick={() => { void navigator.clipboard?.writeText(v).then(() => setCopied(true)); }}>{copied ? "Copiée" : "Copier la réponse"}</button>
    </div>
  );
}
