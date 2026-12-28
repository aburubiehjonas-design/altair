/** Publication Facebook en ligne : ce qui se modifie depuis ALTAIR (appli MARKETING, tour 136). */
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
