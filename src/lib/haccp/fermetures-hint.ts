import { pathHidden, type ModuleView } from "@/lib/modules/packs";

/**
 * Une fermeture notée dans HACCP sert aussi ailleurs, et peut être annoncée aux clients (Google, Facebook, Xiaohongshu) quand
 * la publication automatique est activée. L'aide ne parlait que des relevés (C07-257).
 */
export function fermeturesHint(view: ModuleView): string {
  const aussi = [
    ...(pathHidden("/planning", view) ? [] : ["le budget du planning"]),
    ...(pathHidden("/achats", view) ? [] : ["les commandes à prévoir"]),
    ...(pathHidden("/facebook", view)
      ? []
      : ["les annonces de fermeture sur Google et vos réseaux, si vous les avez activées"]),
  ];
  const base = pathHidden("/haccp", view)
    ? "Congés, travaux, jour férié."
    : "Congés, travaux, jour férié : rien n'est attendu ni rappelé ces jours-là.";
  if (!aussi.length) return base;
  return `${base} Ces dates comptent aussi pour ${new Intl.ListFormat("fr").format(aussi)}.`;
}
