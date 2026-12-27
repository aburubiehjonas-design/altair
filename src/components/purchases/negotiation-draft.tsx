"use client";
import { copyText } from "@/components/ui/copy-text";
import { useId, useState } from "react";
import { buttonClass } from "@/components/ui/primitives";

/**
 * Brouillon d'e-mail de négociation (v0.397). ALTAIR n'envoie rien : la personne corrige le texte, puis le copie ou
 * l'ouvre dans sa propre messagerie (lien mailto) et l'envoie elle-même.
 */
export function NegotiationDraft({
  to,
  subject,
  text,
  supplierName,
}: {
  to: string;
  subject: string;
  text: string;
  supplierName: string | null;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [dest, setDest] = useState(to);
  const [obj, setObj] = useState(subject);
  const [body, setBody] = useState(text);
  const [copied, setCopied] = useState(false);
  const field =
    "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg focus:border-accent focus:outline-none";
  const mailto = `mailto:${encodeURIComponent(dest.trim())}?subject=${encodeURIComponent(obj)}&body=${encodeURIComponent(body)}`;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-draft-open className={buttonClass("secondary", "sm")}>
        {supplierName ? `E-mail à ${supplierName}` : "Préparer un e-mail"}
      </button>
    );
  }
  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface-2/40 p-3" data-draft>
      <p className="text-xs text-muted">ALTAIR n&apos;envoie rien : vous envoyez.</p>
      <label htmlFor={`${id}-to`} className="block text-xs font-semibold text-muted">
        À
      </label>
      <input
        id={`${id}-to`}
        type="email"
        autoComplete="off"
        value={dest}
        onChange={(e) => setDest(e.target.value)}
        placeholder="E-mail du fournisseur"
        className={field}
      />
      <label htmlFor={`${id}-subject`} className="block text-xs font-semibold text-muted">
        Objet
      </label>
      <input id={`${id}-subject`} value={obj} onChange={(e) => setObj(e.target.value)} className={field} />
      <label htmlFor={`${id}-body`} className="block text-xs font-semibold text-muted">
        Message
      </label>
      <textarea id={`${id}-body`} value={body} onChange={(e) => setBody(e.target.value)} rows={12} className={field} />
      <div className="flex flex-wrap gap-2">
        <a href={mailto} className={buttonClass("primary", "sm")}>
          Ouvrir ma messagerie
        </a>
        <button
          type="button"
          onClick={() => {
            void copyText(`${obj}\n\n${body}`, null).then(setCopied);
          }}
          className={buttonClass("secondary", "sm")}
        >
          {copied ? "Copié" : "Copier"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost", "sm")}>
          Fermer
        </button>
      </div>
    </div>
  );
}
