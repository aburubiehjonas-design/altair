"use client";
import { useState } from "react";
import { Label } from "@/components/ui/primitives";
import { MAX_CAPTION, MAX_HASHTAGS, countHashtags } from "@/lib/social/rules";

const area = "min-h-32 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";

/** Légende d'une publication, avec le compte des caractères et des hashtags (limites d'Instagram) pendant la saisie. */
export function CaptionField({
  defaultValue = "",
  extraHashtags = "",
  tall = false,
}: {
  defaultValue?: string;
  /** Hashtags ajoutés à la fin à l'enregistrement : comptés avec la légende. */
  extraHashtags?: string;
  tall?: boolean;
}) {
  const [text, setText] = useState(defaultValue);
  const tags = countHashtags(`${text} ${extraHashtags}`);
  const over = tags > MAX_HASHTAGS;
  return (
    <div>
      <Label htmlFor="caption" required>
        Légende
      </Label>
      <textarea
        id="caption"
        name="caption"
        required
        maxLength={MAX_CAPTION}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby="caption-count"
        className={`${area} ${tall ? "min-h-48" : ""}`}
      />
      <p
        id="caption-count"
        className={`mt-1 text-xs ${over ? "font-semibold text-danger" : "text-muted"}`}
        data-caption-count
      >
        {text.length.toLocaleString("fr-FR")} / {MAX_CAPTION.toLocaleString("fr-FR")} caractères · {tags} /{" "}
        {MAX_HASHTAGS} hashtags{over ? " : Instagram refusera la publication" : ""}
      </p>
    </div>
  );
}
