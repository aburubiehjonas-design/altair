import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { browserOrigin, inPhoneBrowser, isAppFileRoute } from "@/lib/pwa/app-files";
import { createAppFileToken, readAppFileToken } from "@/lib/pwa/app-file-link";

/**
 * Fichiers dans les applications des stores (v0.590, AP-01/AP-02 de l'audit des applis) : toute page qui renvoie un
 * fichier doit être reconnue, sinon elle resterait bloquée dans la vue web de l'application.
 */
const ROOT = path.join(process.cwd(), "src/app");

/** Pages-fichiers volontairement hors de la liste, avec la raison. */
const OUTSIDE: { re: RegExp; why: string }[] = [
  { re: /^\/api\//, why: "appels techniques, pas des liens" },
  { re: /\/(photo|image|logo|capture)\/[^/]+$/, why: "images affichées dans la page" },
  { re: /^\/achats\/commandes\/[^/]+\/pdf$/, why: "bon de commande : lien signé à lui (order-pdf-link)" },
  { re: /^\/(controle|devis-client)\//, why: "pages publiques à jeton, ouvertes hors application" },
  { re: /^\/ouvrir\//, why: "la route d'ouverture elle-même" },
];

function fileRoutes(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "route.ts" && /Content-Disposition|contentDisposition/i.test(fs.readFileSync(p, "utf8")))
        out.push(
          p
            .slice(ROOT.length)
            .replace(/\/route\.ts$/, "")
            .replace(/\/\([^)]+\)/g, "")
            .replace(/\[[^\]]+\]/g, "x1"),
        );
    }
  };
  walk(ROOT);
  return out;
}

describe("Fichiers ouverts hors de la vue web des applications", () => {
  it("chaque page qui renvoie un fichier est reconnue (ou écartée avec une raison)", () => {
    const routes = fileRoutes();
    expect(routes.length).toBeGreaterThan(40);
    const missing = routes.filter((r) => !isAppFileRoute(r) && !OUTSIDE.some((o) => o.re.test(r)));
    expect(missing).toEqual([]);
  });
  it("requête et ancre ignorées, pages ordinaires non concernées", () => {
    expect(isAppFileRoute("/haccp/historique/export?du=2026-12-01#x")).toBe(true);
    expect(isAppFileRoute("/rh/bulletins/abc/page/2")).toBe(true);
    expect(isAppFileRoute("/haccp/historique")).toBe(false);
    expect(isAppFileRoute("/fichiers")).toBe(false);
  });
  it("adresse « www. » pour le navigateur du téléphone, inchangée en développement", () => {
    expect(browserOrigin("https://altair.paris")).toBe("https://www.altair.paris");
    expect(browserOrigin("https://www.altair.paris")).toBe("https://www.altair.paris");
    expect(browserOrigin("http://localhost:3000")).toBe("http://localhost:3000");
    expect(inPhoneBrowser("https://altair.paris/ouvrir/abc")).toBe("https://www.altair.paris/ouvrir/abc");
  });
});

describe("Lien signé d'ouverture d'un fichier", () => {
  const env = { ALTAIR_ENCRYPTION_KEY: "cd".repeat(32) };
  const base = {
    u: "22222222-2222-4222-8222-222222222222",
    o: "11111111-1111-4111-8111-111111111111",
    e: "44444444-4444-4444-8444-444444444444",
  };
  it("valide 5 minutes, signature vérifiée", () => {
    const now = new Date(Date.UTC(2026, 11, 18, 12));
    const t = createAppFileToken({ ...base, p: "/moi/document?id=1" }, now, env);
    expect(readAppFileToken(t, new Date(now.getTime() + 60_000), env)).toMatchObject({
      ...base,
      p: "/moi/document?id=1",
    });
    expect(readAppFileToken(t, new Date(now.getTime() + 6 * 60_000), env)).toBeNull();
    expect(readAppFileToken(`${t.slice(0, -2)}xx`, now, env)).toBeNull();
    expect(readAppFileToken(t, now, { ALTAIR_ENCRYPTION_KEY: "ef".repeat(32) })).toBeNull();
  });
  it("restaurant invalide ignoré, chemin qui n'est pas un fichier ALTAIR refusé", () => {
    const now = new Date();
    expect(
      readAppFileToken(createAppFileToken({ ...base, e: "pas-un-id", p: "/moi/document" }, now, env), now, env)?.e,
    ).toBeNull();
    for (const bad of [
      "/haccp",
      "https://evil.example/moi/document",
      "/moi/../admin",
      "//evil/moi/document",
      "/moi/document x",
    ])
      expect(() => createAppFileToken({ ...base, p: bad }, now, env)).toThrow();
  });
});
