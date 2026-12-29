/** Appli MARKETING, tour 18 : une alerte à traiter au téléphone n'ouvre pas une page gardée pour l'ordinateur. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STORE_APPS, storeAppAllows, storeAppDesktopOnly } from "@/lib/pwa/store-apps";

const app = STORE_APPS.find((a) => a.code === "marketing")!;
const lire = (f: string) => readFileSync(`src/lib/services/marketing/${f}.ts`, "utf8");

describe("Liens des notifications Marketing", () => {
  it("s'ouvrent dans l'appli, sans étape « sur ordinateur »", () => {
    for (const lien of [
      "/reputation?f=a_repondre",
      "/reputation/311a7695-3e52-484d-acad-f483f6a28797",
      "/reputation/actualites",
      "/instagram#en-echec",
      "/facebook#en-echec",
      "/xiaohongshu",
    ]) {
      expect(storeAppAllows(app, lien), lien).toBe(true);
      expect(storeAppDesktopOnly(app, lien.split(/[?#]/)[0]!), lien).toBe(false);
    }
  });

  it("anciens avis à relire : la liste s'ouvre sur « À répondre » ; publications non parues : sur « En échec »", () => {
    expect(lire("avis-auto-anciens")).toContain('href: "/reputation?f=a_repondre"');
    expect(lire("social-envoi")).toContain("failedByPage(rows");
    expect(lire("social-suivi")).toContain("#en-echec`");
  });
});
