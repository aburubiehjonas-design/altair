// Lot E « rachat » (v0.669) : le dépôt GitHub est public. Garde-fous sur ce qu'il ne doit jamais contenir.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);
const text = (f: string) => {
  try {
    const b = readFileSync(f);
    return b.includes(0) ? "" : b.toString("utf8");
  } catch {
    return ""; // fichier supprimé dans l'arbre de travail
  }
};

/**
 * Adresses personnelles qui ne doivent jamais être publiées, données par leur empreinte SHA-256 (l'adresse elle-même
 * n'est pas écrite ici). Ajouter une empreinte : printf '%s' 'adresse' | sha256sum.
 */
const PRIVATE_EMAIL_SHA256 = new Set(["4318aa61ef945e49eeb21390e8e706a474e4629bec72f4a741d4465a2a79f5de"]);

/** Concurrents directs : jamais nommés dans le code ni les documents (règle du porteur du 18/12/2026). */
const COMPETITORS =
  /\b(Combo|Skello|Traqfood|Yokitup|BackResto|Snapshift|Agendrix|Planday|Epack|Octopus|Inpulse|Melba|Malou|Popvalet|Kelio)\b/;
/** Seules exceptions : citation d'une source technique lue (accès à l'API Cashpad) et garde-fous qui listent les noms. */
const COMPETITOR_ALLOWED = new Set([
  "INTEGRATION_REGISTRY.md",
  "src/lib/integrations/registry.ts",
  "src/lib/cashpad/client.ts",
  "CHANGELOG.md", // figé à la v0.643.1, historique
  "tests/unit/site-public.test.ts",
  "tests/unit/depot-public.test.ts",
  "tests/unit/templates.test.ts",
  "tests/unit/contract-trames.test.ts",
  "tests/fixtures/trame-docx.ts", // trame de test fictive : vérifie que le nom est remplacé
]);

describe("dépôt public", () => {
  it("aucun document Word ou texte d'avocat versionné (trames de contrat en base depuis la v0.659)", () => {
    expect(files.filter((f) => /\.(docx?|odt|pages|rtf)$/i.test(f))).toEqual([]);
    expect(files.filter((f) => f.startsWith("trames/"))).toEqual([]);
  });

  it("aucune adresse e-mail personnelle du porteur", () => {
    const leaks: string[] = [];
    for (const f of files) {
      for (const m of text(f).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
        if (PRIVATE_EMAIL_SHA256.has(createHash("sha256").update(m[0].toLowerCase()).digest("hex"))) leaks.push(f);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("aucun concurrent direct nommé hors des exceptions listées", () => {
    const hits = files.filter(
      (f) => !COMPETITOR_ALLOWED.has(f) && !f.startsWith("public/fonts/") && COMPETITORS.test(text(f)),
    );
    expect(hits).toEqual([]);
  });

  it("le code porte la licence propriétaire d'AJM", () => {
    expect(text("LICENSE")).toContain("AJM SAS");
  });
});
