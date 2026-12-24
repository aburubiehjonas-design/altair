import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { suiteVerification } from "@/lib/web/reprise-panne";

const lire = (p: string) => readFileSync(p, "utf8");

describe("appli HACCP, tour 22 : panne du serveur et appareil retiré", () => {
  it("l'écran repart seul après une panne constatée, jamais en boucle sur une erreur propre à la page", () => {
    expect(suiteVerification(true, false)).toBe("arreter");
    expect(suiteVerification(false, false)).toBe("attendre");
    expect(suiteVerification(false, true)).toBe("attendre");
    expect(suiteVerification(true, true)).toBe("reprendre");
  });

  it("« Réessayer » redemande la page au serveur et remet la saisie", () => {
    const s = lire("src/components/shell/module-error.tsx");
    expect(s).toContain("router.refresh()");
    expect(s).toContain("onClick={reessayer}");
    expect(s).toContain("detail: { depuis }");
    expect(lire("src/app/global-error.tsx")).toContain("onClick={recharger}");
  });

  it("un appareil retiré arrive sur l'appairage, sauf si un compte était ouvert", () => {
    const s = lire("src/lib/auth/session.ts");
    expect(s).toContain("redirect(`/tablette?retire=${retire}`)");
    expect(s).toMatch(/modeAppareilRetire[\s\S]{0,120}if \(await readSessionToken\(\)\) return null;/);
    const connexion = lire("src/app/login/actions.ts");
    expect(connexion.match(/await oublierAppareilRetire\(\);/g)).toHaveLength(2);
  });
});
