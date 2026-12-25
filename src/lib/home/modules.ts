import { PACKS, type PackCode, type PackDef } from "@/lib/modules/packs";

/**
 * « Mes modules » de l'accueil : chaque tuile ouvre la même page que le menu (C08-158). Avant, l'accueil faisait son propre
 * calcul : un chef lisait « Marketing : pas inclus dans votre accès » alors que le menu lui ouvrait les fiches clients, et
 * « Achats » menait à la liste des commandes au lieu de l'accueil du module. Un module que le menu n'ouvre pas à cette
 * personne n'a pas de tuile : il est nommé dans `closed`.
 */
export function homeModules(
  packs: readonly PackCode[],
  order: readonly PackCode[],
  menu: Partial<Record<string, string>>,
): { open: { p: PackDef; href: string }[]; closed: string[] } {
  const mine = order.flatMap((code) => PACKS.filter((p) => p.code === code && packs.includes(code)));
  return {
    open: mine.flatMap((p) => (menu[p.code] ? [{ p, href: menu[p.code]! }] : [])),
    closed: mine.filter((p) => !menu[p.code]).map((p) => p.label),
  };
}
