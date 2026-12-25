import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lire = (f: string) => readFileSync(`src/app/${f}`, "utf8");

/** Tour 19 de l'appli HACCP : « retour » ne rouvre jamais un formulaire déjà envoyé, ni l'appairage déjà fait. */
describe("bouton retour de l'appli HACCP", () => {
  it.each(["(app)/haccp/actions.ts", "(app)/haccp/refroidissement/actions.ts", "(app)/haccp/personnel/actions.ts"])(
    "%s : l'écran suivant remplace le formulaire envoyé",
    (f) => {
      const appels = lire(f).match(/\bredirect\([\s\S]*?\);/g) ?? [];
      expect(appels.length).toBeGreaterThan(0);
      for (const a of appels) expect(a).toContain("RedirectType.replace");
    },
  );

  it("l'appairage et la déconnexion ne restent pas derrière l'écran ouvert", () => {
    const s = lire("tablette/actions.ts");
    expect(s).toContain("redirect(TABLET_HOME[paired.mode], RedirectType.replace)");
    expect(s).toContain('redirect("/tablette?deconnecte=1", RedirectType.replace)');
  });

  it.each(["historique", "temperatures", "actions-correctives", "tracabilite", "etiquettes", "decongelation"])(
    "%s : « Suivant » mène en haut de la liste, pas en bas de la page",
    (p) => {
      const s = lire(`(app)/haccp/${p}/page.tsx`);
      expect(s).toMatch(/id="registre" className="[^"]*scroll-mt-20/);
      expect(s.slice(s.indexOf("<Pager"))).toContain("#registre`");
    },
  );

  it("retour après une réception : la liste, pas le formulaire en deux étapes resté dans l'historique", () => {
    const fiche = lire("(app)/haccp/receptions/[id]/page.tsx");
    expect(fiche.slice(fiche.indexOf('sp.ok === "1"'))).toContain("<RetourApresReception");
  });
});
