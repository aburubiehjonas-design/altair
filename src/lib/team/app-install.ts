/**
 * Un e-mail par accès salarié (v0.256, demande du porteur du 07/12/2026) : quand on ajoute un accès sur la fiche d'un
 * salarié, il reçoit pour CHAQUE accès ajouté un e-mail avec le lien de l'application du module à installer sur son
 * téléphone (icônes par module de la v0.224, src/lib/pwa/module-apps.ts). Règles pures, sans base.
 */
import { MODULE_APPS, type ModuleAppCode } from "@/lib/pwa/module-apps";
import { ACCESS_PARTS, ACCESS_PART_LABEL, type AccessPart } from "./access-parts";

export interface InstallApp {
  name: string;
  path: string;
}

/** Applications à installer pour chaque accès (l'espace salarié est l'application générale ALTAIR). */
const PART_APPS: Record<AccessPart, readonly (ModuleAppCode | "altair" | "marketing")[]> = {
  planning: ["mon-planning"],
  espace: ["altair"],
  haccp: ["haccp"],
  pointeuse: ["pointeuse"],
  commande: ["achats"],
  marketing: ["marketing"],
  rh: ["planning", "pointeuse"],
};

export function appsForPart(part: AccessPart): InstallApp[] {
  return PART_APPS[part].map((code) => {
    if (code === "altair") return { name: "ALTAIR (espace salarié)", path: "/moi" };
    // Marketing n'a pas d'icône de module installable (v0.224) : son application des stores ouvre « Mes fichiers ».
    if (code === "marketing") return { name: "ALTAIR Marketing", path: "/marketing-aujourdhui" };
    const app = MODULE_APPS.find((a) => a.code === code)!;
    // Même nom que l'application des stores « ALTAIR - COMMANDE » (v0.334).
    return { name: code === "achats" ? "ALTAIR Commande" : app.name, path: app.startUrl };
  });
}

/** Accès ajoutés : ceux de `after` absents de `before` (un accès déjà ouvert ne renvoie pas d'e-mail). */
export function addedParts(before: readonly AccessPart[], after: readonly AccessPart[]): AccessPart[] {
  return ACCESS_PARTS.filter((p) => after.includes(p) && !before.includes(p));
}

export const partLabel = (p: AccessPart) => ACCESS_PART_LABEL[p].label;
