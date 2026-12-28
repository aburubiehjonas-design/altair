import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Rien d'écrit qu'une page déjà ouverte montrerait, ou session ouverte, fermée ou remplacée (le témoin change, tout est relu). */
const SANS_EFFET = [
  "exportAction",
  "openLoyaltyCardAction",
  "openCardAction",
  "signupAction",
  "transferOwnershipAction",
  "startAssistanceAction",
  "deleteAccountAction",
  "resetAction",
  "loginAction",
  "verifyMfaAction",
  "cancelMfaAction",
  "logoutAction",
  "acceptInviteAction",
  "confirmAction",
  "setupAction",
  "pairAction",
];

describe("bouton retour après un enregistrement (C11-165)", () => {
  it("une action qui enregistre puis change de page rafraîchit les pages déjà ouvertes", () => {
    const fautes = readdirSync("src/app", { recursive: true, encoding: "utf8" })
      .filter((f) => /actions\.ts$/.test(f))
      .flatMap((f) => {
        const s = readFileSync(join("src/app", f), "utf8");
        return [...s.matchAll(/^export async function (\w+)/gm)].flatMap((m) => {
          const fin = s.indexOf("\nexport ", m.index + 1);
          const corps = s.slice(m.index, fin < 0 ? undefined : fin);
          // Les aides `run`, `runUneFois`, `gesture` et `refresh` rafraîchissent leur module ; un témoin (cookie) changé relit tout.
          const suivi = /revalidat|\b(run|runUneFois|gesture|refresh|cookies)\(/.test(corps);
          return corps.includes("redirect(") && !suivi && !SANS_EFFET.includes(m[1]!) ? [`${f} ${m[1]}`] : [];
        });
      });
    expect(fautes).toEqual([]);
  });

  it("changer de restaurant oublie les pages de l'ancien", () => {
    const s = readFileSync("src/app/(app)/actions.ts", "utf8");
    const corps = s.slice(s.indexOf("function switchOrganizationAction"));
    expect(corps.slice(0, corps.indexOf("redirect(await landing"))).toContain('revalidatePath("/", "layout")');
  });
});
