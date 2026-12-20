import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { autoriserRechargement, estErreurNouvelleVersion } from "@/lib/web/nouvelle-version";

/** Onglet resté ouvert pendant une mise en ligne (20/12/2026) : erreurs reconnues, un seul rechargement par minute. */
describe("erreurs d'un onglet resté sur l'ancienne version", () => {
  it("reconnaît les morceaux de code et les actions disparus", () => {
    const chunk = Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" });
    expect(estErreurNouvelleVersion(chunk)).toBe(true);
    expect(estErreurNouvelleVersion(new Error("Failed to load chunk /_next/static/chunks/abc.js"))).toBe(true);
    expect(estErreurNouvelleVersion(new TypeError("Failed to fetch dynamically imported module: https://x/a.js"))).toBe(
      true,
    );
    const action = Object.assign(
      new Error(
        'Server Action "7f3a9c" was not found on the server. \nRead more: https://nextjs.org/docs/messages/failed-to-find-server-action',
      ),
      { name: "UnrecognizedActionError" },
    );
    expect(estErreurNouvelleVersion(action)).toBe(true);
  });

  it("laisse passer les vraies erreurs (écran d'erreur habituel)", () => {
    expect(estErreurNouvelleVersion(new Error("Accès refusé"))).toBe(false);
    expect(estErreurNouvelleVersion(new TypeError("Cannot read properties of undefined"))).toBe(false);
    expect(estErreurNouvelleVersion(null)).toBe(false);
    expect(estErreurNouvelleVersion(42)).toBe(false);
  });

  it("ne recharge qu'une fois par minute (jamais de boucle)", () => {
    const m = new Map<string, string>();
    const s = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    expect(autoriserRechargement(s, 1_000_000)).toBe(true);
    expect(autoriserRechargement(s, 1_030_000)).toBe(false);
    expect(autoriserRechargement(s, 1_061_000)).toBe(true);
    expect(autoriserRechargement(null, 1_000_000)).toBe(false);
  });
});

describe("clé des actions serveur stable entre deux mises en ligne", () => {
  it("la CI fournit la clé à la construction de l'image", () => {
    const docker = readFileSync("Dockerfile", "utf8");
    expect(docker).toMatch(/--mount=type=secret,id=actions_key/);
    expect(docker).toMatch(/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY/);
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toMatch(/secret-files: actions_key=/);
  });
});
