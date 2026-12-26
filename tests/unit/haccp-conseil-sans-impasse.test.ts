import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STORE_APPS, avecPageDemandee, storeAppRedirect } from "@/lib/pwa/store-apps";

const page = (p: string) => readFileSync(`src/app/(app)/haccp/${p}/page.tsx`, "utf8");

describe("appli HACCP, tour 85 : un conseil garde toujours le bouton qui permet de le suivre", () => {
  it("le garde des liens laisse affichés ceux qui passent par le site", () => {
    expect(readFileSync("src/components/shell/store-app-link-guard.tsx", "utf8")).toContain("[data-par-le-site]");
  });

  it("chaque lien vers un autre module est marqué dans les écrans qui le demandent", () => {
    for (const p of ["allergenes", "qualite"]) expect(page(p)).toMatch(/href="\/menus"\s+data-par-le-site/);
    expect(page("controle-officiel")).toMatch(/administration\/etablissements\/\$\{cur\.id\}`\}\s+data-par-le-site/);
    expect(page("pms").match(/data-par-le-site/g)).toHaveLength(3);
  });

  it("ces pages s'ouvrent dans l'appli sur la proposition d'aller au navigateur", () => {
    const haccp = STORE_APPS.find((a) => a.code === "haccp")!;
    for (const p of [
      "/menus",
      "/administration",
      "/administration/etablissements/3629b7ff-79b6-4b64-b62f-f3b35807269e",
    ]) {
      const away = storeAppRedirect(haccp, p);
      expect(away).toBe("/hors-application");
      expect(avecPageDemandee(away!, p)).toContain("page=");
    }
  });

  it("« Aucun écart à traiter » ne promet pas que tout est en ordre : rien n'est peut-être encore suivi", () => {
    expect(page("actions-correctives")).not.toContain("Tout est en ordre");
  });
});
