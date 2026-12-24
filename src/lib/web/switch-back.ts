import { vueGardee } from "./vue-gardee";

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
  return `/${parts.slice(0, 2).join("/")}`;
}

/** Même page (`vue` : adresse affichée au moment du choix) : la période, l'onglet et le filtre suivent (`vueGardee`). */
export function backWithView(back: string, vue: FormDataEntryValue | null): string {
  if (typeof vue !== "string") return back;
  const [path, q = ""] = vue.split("?");
  if (path !== back) return back;
  const garde = new URLSearchParams(vueGardee(back, new URLSearchParams(q)));
  return garde.size ? `${back}?${garde}` : back;
}
