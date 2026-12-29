import { vueGardee } from "./vue-gardee";

/**
 * Rubriques qui n'existent qu'avec un identifiant : sans lui, l'adresse menait à « page introuvable » (C07-232). On remonte à la
 * page qui liste ces fiches ; un test relit les dossiers de pages pour qu'aucune n'y échappe.
 */
const SANS_LISTE: Record<string, string> = {
  "/administration/etablissements": "/administration",
  "/administration/societes": "/administration",
  "/haccp/checklists/resultats": "/haccp/checklists",
  "/maintenance/pannes": "/administratif/pannes",
  "/moi/signer": "/moi",
  "/xiaohongshu/publier": "/xiaohongshu",
};

/**
 * Page où revenir après un changement de restaurant : la rubrique en cours (/planning, /haccp/temperatures…), sans
 * identifiant (une fiche d'un autre restaurant n'existe pas) ni paramètres ; la console /plateforme ramène à l'accueil.
 */
export function switchBack(raw: FormDataEntryValue | null): string {
  const path = typeof raw === "string" && /^\/[a-z0-9\-/]*$/.test(raw) ? raw : "/";
  const parts: string[] = [];
  for (const seg of path.split("/").filter(Boolean)) {
    if (/\d/.test(seg) && /^[0-9a-f-]{8,}$|^\d+$/.test(seg)) break;
    parts.push(seg);
  }
  if (parts[0] === "plateforme") return "/";
  const back = `/${parts.join("/")}`;
  return SANS_LISTE[back] ?? back;
}

const FICHE_RESTAURANT = /^\/administration\/etablissements\/[0-9a-f-]{36}(\/supprimer)?$/;

/**
 * Restaurant choisi dans l'en-tête depuis les réglages d'un autre : on arrive sur les mêmes réglages, même onglet, du restaurant
 * choisi (C07-232). Jamais sur la page de suppression. Null : on n'était pas sur la fiche d'un restaurant, ou « Tous » est choisi.
 */
export function ficheDuRestaurant(raw: FormDataEntryValue | null, vue: FormDataEntryValue | null, id: string) {
  if (id === "all" || typeof raw !== "string" || !FICHE_RESTAURANT.test(raw)) return null;
  const [path, q = ""] = typeof vue === "string" ? vue.split("?") : [""];
  const onglet = path === raw && !raw.endsWith("/supprimer") ? new URLSearchParams(q).get("onglet") : null;
  const suite = onglet && /^[a-z]{1,20}$/.test(onglet) ? `?onglet=${onglet}` : "";
  return `/administration/etablissements/${id}${suite}`;
}

/** Même page (`vue` : adresse affichée au moment du choix) : la période, l'onglet et le filtre suivent (`vueGardee`). */
export function backWithView(back: string, vue: FormDataEntryValue | null): string {
  if (typeof vue !== "string") return back;
  const [path, q = ""] = vue.split("?");
  if (path !== back) return back;
  const garde = new URLSearchParams(vueGardee(back, new URLSearchParams(q)));
  return garde.size ? `${back}?${garde}` : back;
}
