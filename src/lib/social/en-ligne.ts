/** Publication Facebook en ligne : ce qui se modifie depuis ALTAIR (appli MARKETING, tour 136). */
import { networkLabel } from "@/lib/social/rules";

type EnLigne = {
  kind: string;
  status: string;
  caption: string;
  external: Record<string, { id: string; retiree?: string; texte?: string }>;
};

/** Photo ou carrousel publié par ALTAIR et encore visible. Une vidéo ou une story se gère sur Facebook. */
export const modifiableSurFacebook = (p: Omit<EnLigne, "caption">) =>
  (p.kind === "post" || p.kind === "carrousel") &&
  (p.status === "publie" || p.status === "partiel") &&
  /^\d+_\d+$/.test(p.external.facebook?.id ?? "") &&
  !p.external.facebook?.retiree;

/** Texte visible sur Facebook : la correction faite après la parution, sinon la légende. */
export const facebookTexte = (p: Pick<EnLigne, "caption" | "external">) => p.external.facebook?.texte ?? p.caption;

const noms = (reseaux: string[]) => reseaux.map(networkLabel).join(" et ");
/** Ce qui s'est vraiment passé après « Annuler » : parue sur un réseau, ou partie au même moment, elle y est encore (C04-422). */
export function messageAnnulation({ online, peutEtre }: { online: string[]; peutEtre: string[] }): string {
  const fait = online.length
    ? `Le reste est abandonné. Elle reste en ligne sur ${noms(online)}.`
    : "Publication annulée.";
  return peutEtre.length
    ? `${fait} Elle est peut-être déjà partie sur ${noms(peutEtre)} : regardez-y dans quelques minutes.`
    : fait;
}
