/**
 * Bouton « Réserver une table » de la fiche Google (v0.447, demande du porteur du 14/12/2026) : ALTAIR pose sur la fiche le lien
 * de sa page de réservation, sans passer par le programme « Réserver avec Google » (réservé aux plateformes agréées).
 *
 * Google Business Profile, Place Actions API v1, documentation officielle relue le 14/12/2026 :
 * - liste : GET https://mybusinessplaceactions.googleapis.com/v1/locations/{id}/placeActionLinks
 * - création : POST …/v1/{parent=locations/*}/placeActionLinks, corps PlaceActionLink { uri, placeActionType, isPreferred }
 * - modification : PATCH …/v1/{placeActionLink.name}?updateMask=uri,isPreferred,isDisabled (champs modifiables : uri, placeActionType,
 *   isPreferred, isDisabled) ; un seul lien par (uri, type, établissement), sinon ALREADY_EXISTS.
 * - retrait : DELETE …/v1/{placeActionLink.name}, corps vide (relu le 27/12/2026).
 * providerType MERCHANT = lien du restaurant, AGGREGATOR_3P = plateforme (TheFork, partenaire « Réserver avec Google ») ;
 * isEditable dit si le lien peut être modifié par le client de l'API. Un seul lien « préféré » par type.
 * Droit OAuth business.manage (déjà demandé par la connexion Google d'ALTAIR) ; l'API doit être activée dans le projet Google.
 */
import { GoogleError, call, defaultFetcher, httpsUri, type GoogleFetcher } from "./business";
import { GBP_PLACE_ACTIONS, locationId } from "./insights";

export const DINING_RESERVATION = "DINING_RESERVATION";

export interface BookingLink {
  name: string;
  uri: string;
  provider: "restaurant" | "plateforme" | "inconnu";
  preferred: boolean;
  editable: boolean;
  disabled: boolean;
}

const LINK_NAME_RE = /^locations\/[\w-]+\/placeActionLinks\/[\w-]+$/;
export const isPlaceActionLinkName = (s: string) => LINK_NAME_RE.test(s);

/** Lien Google → lien ALTAIR (null : pas un lien de réservation de table ou champs manquants). */
export function mapBookingLink(o: Record<string, unknown>): BookingLink | null {
  if (o.placeActionType !== DINING_RESERVATION) return null;
  const name = typeof o.name === "string" && isPlaceActionLinkName(o.name) ? o.name : null;
  const uri = httpsUri(o.uri);
  if (!name || !uri) return null;
  const p = o.providerType;
  return {
    name,
    uri,
    provider: p === "MERCHANT" ? "restaurant" : p === "AGGREGATOR_3P" ? "plateforme" : "inconnu",
    preferred: o.isPreferred === true,
    editable: o.isEditable !== false,
    disabled: o.isDisabled === true,
  };
}

/** Message clair quand l'API Place Actions n'est pas activée dans le projet Google (code 403 SERVICE_DISABLED ou quota 0). */
function explain(e: unknown): never {
  if (e instanceof GoogleError && e.code === "no_access" && e.detail === "quota")
    throw new GoogleError(
      "Google refuse l'accès aux liens de la fiche : cela ne vient pas de votre compte. Prévenez ALTAIR depuis l'aide (code : Place Actions API).",
      403,
      false,
      "no_access",
      "quota",
    );
  throw e;
}

/** Liens « Réserver une table » de la fiche (restaurant et plateformes). */
export async function listBookingLinks(
  token: string,
  locationName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<BookingLink[]> {
  const id = locationId(locationName);
  const out: BookingLink[] = [];
  let page: string | null = null;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ pageSize: "100", filter: `placeActionType=${DINING_RESERVATION}` });
    if (page) q.set("pageToken", page);
    const o = await call(token, "GET", `${GBP_PLACE_ACTIONS}/${id}/placeActionLinks?${q}`, f).catch(explain);
    for (const l of Array.isArray(o.placeActionLinks) ? (o.placeActionLinks as Record<string, unknown>[]) : []) {
      const m = mapBookingLink(l);
      if (m) out.push(m);
    }
    page = typeof o.nextPageToken === "string" && o.nextPageToken ? o.nextPageToken : null;
    if (!page) break;
  }
  return out;
}

/** Crée le lien ALTAIR, marqué « préféré » pour être celui que Google montre en premier. */
export async function createBookingLink(
  token: string,
  locationName: string,
  uri: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<BookingLink> {
  if (!httpsUri(uri)) throw new GoogleError("Lien de réservation invalide (https obligatoire).");
  const o = await call(token, "POST", `${GBP_PLACE_ACTIONS}/${locationId(locationName)}/placeActionLinks`, f, {
    uri,
    placeActionType: DINING_RESERVATION,
    isPreferred: true,
  }).catch(explain);
  const m = mapBookingLink(o);
  if (!m) throw new GoogleError("Réponse inattendue de Google après la création du lien.");
  return m;
}

/** Remet l'adresse ALTAIR sur un lien du restaurant déjà posé et le marque « préféré ». */
export async function updateBookingLink(
  token: string,
  linkName: string,
  uri: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<BookingLink> {
  if (!isPlaceActionLinkName(linkName)) throw new GoogleError("Lien Google invalide.");
  if (!httpsUri(uri)) throw new GoogleError("Lien de réservation invalide (https obligatoire).");
  const o = await call(token, "PATCH", `${GBP_PLACE_ACTIONS}/${linkName}?updateMask=uri,isPreferred,isDisabled`, f, {
    uri,
    isDisabled: false,
    placeActionType: DINING_RESERVATION,
    isPreferred: true,
  }).catch(explain);
  const m = mapBookingLink(o);
  if (!m) throw new GoogleError("Réponse inattendue de Google après la modification du lien.");
  return m;
}

/** Retire un lien de la fiche. Déjà retiré chez Google (404) : c'est fait. */
export async function deleteBookingLink(
  token: string,
  linkName: string,
  f: GoogleFetcher = defaultFetcher(),
): Promise<void> {
  if (!isPlaceActionLinkName(linkName)) throw new GoogleError("Lien Google invalide.");
  try {
    await call(token, "DELETE", `${GBP_PLACE_ACTIONS}/${linkName}`, f);
  } catch (e) {
    if (e instanceof GoogleError && e.status === 404) return;
    explain(e);
  }
}

/** Ce qu'il faut faire pour que la fiche mène à `ours` : rien, modifier un lien du restaurant, en créer un, ou le réactiver chez Google. */
export function planBookingLink(
  links: readonly BookingLink[],
  ours: string,
  knownName: string | null,
):
  | { kind: "ok"; link: BookingLink }
  | { kind: "update"; link: BookingLink }
  | { kind: "locked"; link: BookingLink }
  | { kind: "create" } {
  const same = links.find((l) => l.uri === ours);
  // Désactivé sur Google : « déjà posé » serait faux, il est remis en service.
  if (same?.disabled) return { kind: same.editable ? "update" : "locked", link: same };
  if (same) return same.preferred || !same.editable ? { kind: "ok", link: same } : { kind: "update", link: same };
  const mine = knownName ? links.find((l) => l.name === knownName && l.editable) : null;
  if (mine) return { kind: "update", link: mine };
  return { kind: "create" };
}
