import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { cashpadOffered, moduleVisible, type ModuleView } from "./packs";

/** Lignes de Réglages › Connexions ouvertes à la personne : ses modules et ses droits. */
export function comptesARelier(ctx: AccessContext, view: ModuleView) {
  return {
    google: moduleVisible("reputation", view) && hasPermission(ctx, "reviews.view"),
    meta: moduleVisible("instagram", view) && hasPermission(ctx, "marketing.view"),
    xhs: moduleVisible("xiaohongshu", view) && hasPermission(ctx, "marketing.view"),
    club: moduleVisible("groupes", view) && hasPermission(ctx, "reservations.view"),
    gmail: hasPermission(ctx, "team.view") && hasPermission(ctx, "connect.manage"),
    // Caisse Cashpad (v0.635.2) : un accès par établissement, saisi dans Ventes › Caisse Cashpad.
    // Proposée à tous les packs qui lisent les ventes (planning, achats, finance), pas seulement à la Finance (20/12/2026).
    cashpad: cashpadOffered(view) && hasPermission(ctx, "sales.view"),
    pennylane: moduleVisible("banque", view) && hasPermission(ctx, "bank.view"),
  };
}

const NOMS: Record<keyof ReturnType<typeof comptesARelier>, string> = {
  google: "Google",
  meta: "Facebook et Instagram",
  xhs: "Xiaohongshu",
  club: "Club des groupes",
  gmail: "Boîte Gmail d'envoi",
  cashpad: "Cashpad",
  pennylane: "Pennylane",
};

/** Comptes annoncés dans « Mon compte » (C07-103) : seulement ceux que la page Connexions montrera vraiment. */
export const nomsComptesARelier = (ctx: AccessContext, view: ModuleView): string[] =>
  Object.entries(comptesARelier(ctx, view)).flatMap(([k, ouvert]) => (ouvert ? [NOMS[k as keyof typeof NOMS]] : []));
