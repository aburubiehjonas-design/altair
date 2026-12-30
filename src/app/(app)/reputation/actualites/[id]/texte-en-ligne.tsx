"use client";
import { useState } from "react";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";
import { ContactHint } from "@/components/marketing/contact-hint";
import { Label } from "@/components/ui/primitives";
import { SUMMARY_LIMIT } from "../post-fields";

/** Texte d'une actualité déjà sur Google, avec les mêmes repères qu'avant l'envoi. */
export function TexteEnLigne({ text: initial }: { text: string }) {
  const [text, setText] = useState(initial);
  const over = text.length > SUMMARY_LIMIT;
  return (
    <div>
      <Label htmlFor="texte-google" required>
        Texte visible sur Google
      </Label>
      <textarea
        id="texte-google"
        name="summary"
        dir="auto"
        required
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-40 w-full rounded-btn border border-border px-3 py-2 text-base text-fg lg:text-sm field-sizing-content"
      />
      <p className={`mt-1 text-xs ${over ? "text-danger" : "text-muted"}`}>
        {text.length} / {SUMMARY_LIMIT} caractères{over ? " : trop long pour Google" : ""}
      </p>
      <AlcoholHint text={text} onAdd={setText} google />
      {/* Le bouton ne se change plus une fois en ligne : ne pas proposer « Appeler », comme pour une offre. */}
      <ContactHint text={text} offer />
    </div>
  );
}
