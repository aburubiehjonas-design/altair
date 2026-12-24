"use client";
import { useState } from "react";
import { Input, Label } from "@/components/ui/primitives";
import { MAX_CAPTION, MAX_HASHTAGS, countHashtags, parseHashtags, withHashtags } from "@/lib/social/rules";

const area = "min-h-32 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm";

/** Légende d'une publication, avec le compte des caractères et des hashtags (limites d'Instagram) pendant la saisie. */
export function CaptionField({
  defaultValue = "",
  hashtags,
  tall = false,
}: {
  defaultValue?: string;
  /** Champ « Hashtags » sous la légende (absent si non donné) : ajoutés à la fin à l'enregistrement, donc comptés avec elle. */
  hashtags?: string;
  tall?: boolean;
}) {
  const [text, setText] = useState(defaultValue);
  const [extra, setExtra] = useState(hashtags ?? "");
  // Comptés comme à l'enregistrement : un hashtag déjà dans la légende n'est pas ajouté une deuxième fois.
  const tags = countHashtags(withHashtags(text, parseHashtags(extra)));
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
      {hashtags !== undefined && (
        <div className="mt-3">
          <Label htmlFor="hashtags">Hashtags</Label>
          <Input
            id="hashtags"
            name="hashtags"
            value={extra}
            onChange={(e) => setExtra(e.target.value)}
            placeholder="#bistrot #paris11"
          />
          <p className="mt-1 text-xs text-muted">Ajoutés à la fin de la légende, gardés pour la prochaine fois.</p>
        </div>
      )}
    </div>
  );
}
