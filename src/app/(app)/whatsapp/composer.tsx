"use client";
import { useMemo, useState } from "react";
import { announcement, waShareUrl, WA_TEXT_MAX } from "@/lib/whatsapp/rules";
import { CopyButton } from "@/components/ui/copy-button";
import { pluriel } from "@/lib/format/pluriel";

/** Annonce gratuite : texte prêt, ouvert dans WhatsApp (le restaurant choisit sa chaîne, sa liste ou ses contacts). */
export function Composer({ initial, bookingUrl }: { initial: string; bookingUrl: string | null }) {
  const [text, setText] = useState(initial);
  const [link, setLink] = useState(!!bookingUrl);
  // Un texte collé trop long était coupé sans rien dire : il reste entier, avec le nombre de caractères à retirer.
  const trop = text.trim().length - WA_TEXT_MAX;
  const pret = !!text.trim() && trop <= 0;
  const full = useMemo(() => announcement({ text, bookingUrl: link ? bookingUrl : null }), [text, link, bookingUrl]);
  return (
    <div className="space-y-3">
      <label htmlFor="wa-text" className="block text-meta font-medium text-fg">
        Votre message
      </label>
      <textarea
        id="wa-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-invalid={trop > 0}
        aria-describedby={trop > 0 ? "wa-trop" : undefined}
        rows={6}
        placeholder="Ex. Vendredi soir, soirée jazz à partir de 20 h ! Menu spécial à 35 €."
        className="min-h-40 w-full rounded-btn border border-border bg-surface p-3 text-base text-fg lg:text-sm field-sizing-content"
      />
      {trop > 0 && (
        <p id="wa-trop" role="alert" className="text-sm text-danger">
          Message trop long : retirez {pluriel(trop, "caractère")} (1 000 au maximum).
        </p>
      )}
      {bookingUrl && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} className="h-5 w-5" />
          Ajouter le lien pour réserver
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <a
          href={pret ? waShareUrl(full) : undefined}
          aria-disabled={!pret}
          target="_blank"
          rel="noreferrer"
          data-wa-share
          className={`inline-flex h-11 items-center justify-center rounded-btn px-4 text-sm font-semibold text-white lg:h-10 ${pret ? "bg-accent shadow-accent hover:bg-accent-strong" : "pointer-events-none bg-accent/40"}`}
        >
          Ouvrir dans WhatsApp
        </a>
        {pret && <CopyButton text={full} label="Copier" />}
      </div>
    </div>
  );
}
