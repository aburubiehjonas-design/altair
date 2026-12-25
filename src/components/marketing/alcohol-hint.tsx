"use client";
import { ALCOHOL_WARNING, mentionsAlcohol } from "@/lib/marketing/alcohol";

/** Sous un texte écrit à la main : rappel du message de santé quand il parle d'une boisson alcoolisée (C04-220). Ne bloque rien. */
export function AlcoholHint({
  text,
  onAdd,
  google,
  noImage,
}: {
  text: string;
  onAdd: (text: string) => void;
  google?: boolean;
  /** E-mail : il n'y a pas d'image où écrire le message. */
  noImage?: boolean;
}) {
  if (!mentionsAlcohol(text)) return null;
  const said = /abus d['’]alcool/i.test(text);
  if (said && noImage) return null;
  return (
    <div className="mt-1 text-xs text-warning" role="status" data-alcohol-hint>
      Vous parlez d&apos;alcool.{" "}
      {said ? "Le message de santé est là, écrivez-le" : "La loi demande un message de santé"}
      {noImage ? "." : said ? " aussi sur l'image." : ", écrit aussi sur l'image."}
      {google && " Google refuse un bouton ou une offre pour vendre de l'alcool."}
      {!said && (
        <button
          type="button"
          className="flex min-h-11 items-center font-semibold underline lg:min-h-0"
          onClick={() => onAdd(`${text.trimEnd()}\n\n${ALCOHOL_WARNING}`)}
        >
          Ajouter le message
        </button>
      )}
    </div>
  );
}
