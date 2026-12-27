import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicOrigin } from "@/lib/http/public-origin";

const h = (m: Record<string, string>) => ({ get: (k: string) => m[k] ?? null });

describe("publicOrigin", () => {
  it("prend APP_URL sans la barre finale", () => {
    expect(publicOrigin(h({ host: "127.0.0.1:3000" }), { APP_URL: "https://altair.exemple.fr/" })).toBe(
      "https://altair.exemple.fr",
    );
  });
  it("APP_URL vide (docker-compose) : retombe sur ALTAIR_DOMAIN, jamais un lien relatif", () => {
    expect(publicOrigin(h({ host: "127.0.0.1:3000" }), { APP_URL: "", ALTAIR_DOMAIN: "altair.exemple.fr" })).toBe(
      "https://altair.exemple.fr",
    );
  });
  it("sans configuration : en-têtes transmis par le proxy", () => {
    expect(
      publicOrigin(h({ "x-forwarded-proto": "https", "x-forwarded-host": "site.fr", host: "x" }), { APP_URL: "" }),
    ).toBe("https://site.fr");
  });

  it("un lien n'est jamais construit avec l'adresse annoncée par la requête (C13-223)", () => {
    // Invitations, mots de passe et QR codes : l'adresse vient de la configuration du serveur, par publicOrigin seulement.
    const permis = ["src/lib/http/public-origin.ts", "src/proxy.ts"];
    const fautifs = readdirSync("src", { recursive: true, encoding: "utf8" })
      .map((f) => `src/${f}`)
      .filter((f) => /\.tsx?$/.test(f) && !permis.includes(f))
      .filter((f) => /x-forwarded-host|\.get\(["']host["']\)/i.test(readFileSync(f, "utf8")));
    expect(fautifs).toEqual([]);
  });
});
