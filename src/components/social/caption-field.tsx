"use client";
import { useState } from "react";
import { AlcoholHint } from "@/components/marketing/alcohol-hint";
import { Input, Label } from "@/components/ui/primitives";
import {
  IG_SHOWN_HASHTAGS,
  MAX_CAPTION,
  MAX_HASHTAGS,
  countHashtags,
  parseHashtags,
  withHashtags,
} from "@/lib/social/rules";

const area =
  "min-h-32 w-full rounded-btn border border-border px-3 py-2 text-fg shadow-xs text-base lg:text-sm field-sizing-content";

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
  const wanted = parseHashtags(extra);
  const final = withHashtags(text, wanted);
  const tags = countHashtags(withHashtags(text, wanted));
  // Rien n'est coupé en silence : un texte collé trop long reste entier, et un hashtag qui ne tient pas est annoncé.
  const extraChars = text.trim().length - MAX_CAPTION;
  const kept = new Set((final.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((t) => t.toLowerCase()));
  const left = wanted.filter((t) => !kept.has(t.toLowerCase())).length;
  const problem =
    extraChars > 0
      ? `${extraChars.toLocaleString("fr-FR")} ${extraChars > 1 ? "caractères" : "caractère"} de trop : raccourcissez la légende`
      : tags > MAX_HASHTAGS
        ? "Instagram refusera la publication"
        : left > 0
          ? `plus de place pour ${left} ${left > 1 ? "hashtags" : "hashtag"} du champ Hashtags`
          : tags > IG_SHOWN_HASHTAGS
            ? `Instagram en accepte ${IG_SHOWN_HASHTAGS}, gardez les plus utiles`
            : null;
  return (
    <div>
      <Label htmlFor="caption" required>
        Légende
      </Label>
      <textarea
        id="caption"
        name="caption"
        required
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-describedby="caption-count"
        className={`${area} ${tall ? "min-h-48" : ""}`}
      />
      <p
        id="caption-count"
        className={`mt-1 text-xs ${problem ? "font-semibold text-danger" : "text-muted"}`}
        data-caption-count
      >
        {text.length.toLocaleString("fr-FR")} / {MAX_CAPTION.toLocaleString("fr-FR")} caractères · {tags} /{" "}
        {IG_SHOWN_HASHTAGS} hashtags{problem && ` : ${problem}`}
      </p>
      <AlcoholHint text={text} onAdd={setText} />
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
