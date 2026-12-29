import { MESSAGE_COUPURE, envoiSansCoupure } from "@/lib/web/coupure-reseau";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { previewPriceListAction, type PriceImportState } from "./actions";
import { READ_PHOTO } from "./price-drop";

/** L'action ne lit pas l'état précédent : renvoyer tout l'aperçu au serveur alourdirait l'envoi pour rien. */
const nothing: PriceImportState = { status: "idle" };
// Tour 16 (v0.875) : une coupure de réseau pendant la lecture du fichier affiche un message au lieu de la page d'erreur.
const readList = (f: FormData): Promise<PriceImportState> =>
  envoiSansCoupure(previewPriceListAction(nothing, f), { status: "error" as const, message: MESSAGE_COUPURE }, f);
const mark = (file: File) => `${file.name}|${file.size}|${file.lastModified}`;

/**
 * Lecture d'une mercuriale pour un formulaire. Une photo prise de travers est redressée sur l'appareil, puis relue une seule
 * fois. Le même document renvoyé avec un autre fournisseur ou une autre colonne de prix n'est pas relu : son texte, déjà
 * connu, part à la place de la photo, et l'aperçu revient en moins d'une seconde au lieu de plusieurs (C10-157).
 */
export function priceListReader() {
  let last: { mark: string; text: string } | null = null;
  return async (_before: PriceImportState, f: FormData): Promise<PriceImportState> => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return readList(f);
    const key = mark(file);
    if (last?.mark === key) {
      f.set("readText", last.text);
      f.set("file", new File(["déjà lu"], file.name, { type: file.type }));
    }
    let r = await readList(f);
    if (r.status === "error" && r.turn) {
      const upright = await shrinkPhoto(file, { ...READ_PHOTO, turn: r.turn });
      if (upright !== file) {
        f.delete("readText");
        f.set("file", new File([upright], file.name, { type: "image/jpeg" }));
        r = await readList(f);
      }
    }
    if ((r.status === "error" || r.status === "preview") && r.readText) last = { mark: key, text: r.readText };
    return r;
  };
}
