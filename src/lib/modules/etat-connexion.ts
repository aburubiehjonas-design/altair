/** État affiché sur une ligne de Réglages › Connexions, quand chaque établissement relie son propre compte. */
export type LineState = { label: string; tone: "success" | "neutral" | "danger" | "warning" };

export const LINKED: LineState = { label: "Connecté", tone: "success" };
export const TO_LINK: LineState = { label: "À relier", tone: "neutral" };
export const ERROR: LineState = { label: "En erreur", tone: "danger" };

/** « Connecté », « À relier » ou « 1 sur 2 ». */
export function countState(linked: number, total: number): LineState {
  if (!total || !linked) return TO_LINK;
  if (linked === total) return LINKED;
  return { label: `${linked} sur ${total}`, tone: "warning" };
}

/**
 * « En erreur » dès qu'un établissement l'est : un compte refusé affichait « À relier » pour Facebook, Instagram et le Club,
 * comme s'il n'avait jamais été relié, alors que l'accueil disait « ne répondent plus » (audit 360° C08-179).
 */
export const lineState = (places: readonly { linked: boolean; error: boolean }[]): LineState =>
  places.some((p) => p.error) ? ERROR : countState(places.filter((p) => p.linked).length, places.length);

/** Facebook et Instagram : accès terminé, le détail disait « terminé depuis le… » et la liste « Connecté » (C07-217). */
export function metaLineState(places: readonly { state: string; renewal: { expired: boolean } | null }[]): LineState {
  const line = lineState(
    places.map((m) => ({ linked: m.state === "connected", error: m.state === "error" || !!m.renewal?.expired })),
  );
  return line !== ERROR && places.some((m) => m.renewal) ? { label: "À renouveler", tone: "warning" } : line;
}
