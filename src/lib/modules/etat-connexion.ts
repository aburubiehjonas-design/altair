/** État affiché sur une ligne de Réglages › Connexions, quand chaque établissement relie son propre compte. */
export type LineState = { label: string; tone: "success" | "neutral" | "danger" | "warning" };

export const LINKED: LineState = { label: "Connecté", tone: "success" };
export const TO_LINK: LineState = { label: "À relier", tone: "neutral" };
export const ERROR: LineState = { label: "En erreur", tone: "danger" };
export const TO_RENEW: LineState = { label: "À renouveler", tone: "warning" };

/** Un établissement vu depuis une ligne ; `renew` : relié, mais son accès s'arrête bientôt. */
export type LinePlace = { linked: boolean; error: boolean; renew?: boolean };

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
export const lineState = (places: readonly LinePlace[]): LineState =>
  places.some((p) => p.error)
    ? ERROR
    : places.some((p) => p.renew)
      ? TO_RENEW
      : countState(places.filter((p) => p.linked).length, places.length);

/**
 * Restaurants que l'état d'une ligne désigne (C07-303) : avec dix restaurants, « En erreur » ou « 9 sur 10 » ne disait pas
 * lequel, et le lien ouvrait le dernier choisi. `null` : un seul restaurant, ou rien à y faire.
 */
export function linePlaces<T extends LinePlace & { id: string; name: string }>(
  places: readonly T[],
): { id: string; text: string } | null {
  if (places.length < 2) return null;
  const pick = (what: string, list: readonly T[]) =>
    list.length ? { id: list[0]!.id, text: `${what} : ${someNames(list.map((p) => p.name))}` } : null;
  return (
    pick(
      "À réparer",
      places.filter((p) => p.error),
    ) ??
    pick(
      "À renouveler",
      places.filter((p) => p.renew),
    ) ??
    (places.some((p) => p.linked)
      ? pick(
          "Reste à relier",
          places.filter((p) => !p.linked),
        )
      : null)
  );
}
/** « A », « A et B », « A, B et 3 autres ». */
function someNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(" et ");
  return names.length === 3
    ? `${names[0]}, ${names[1]} et ${names[2]}`
    : `${names[0]}, ${names[1]} et ${names.length - 2} autres`;
}

/** Facebook et Instagram : accès terminé, le détail disait « terminé depuis le… » et la liste « Connecté » (C07-217). */
export const metaPlace = (m: { state: string; renewal: { expired: boolean } | null }): LinePlace => ({
  linked: m.state === "connected",
  error: m.state === "error" || !!m.renewal?.expired,
  renew: !!m.renewal && !m.renewal.expired,
});
