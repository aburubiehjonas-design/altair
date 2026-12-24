import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { formatLogLine } from "@/lib/log";

const now = new Date("2026-12-15T18:00:00Z");

describe("journal du serveur (C-14)", () => {
  it("une ligne JSON avec le module tiré de « [module] »", () => {
    const line = JSON.parse(
      formatLogLine("error", ["[planificateur] avis Google", new Error("connexion refusée")], now),
    );
    expect(line).toMatchObject({
      t: "2026-12-15T18:00:00.000Z",
      level: "error",
      scope: "planificateur",
      msg: "avis Google",
    });
    expect(line.err).toMatchObject({ name: "Error", message: "connexion refusée" });
  });
  it("sans module ni erreur : message seul, valeurs formatées", () => {
    expect(JSON.parse(formatLogLine("info", ["prêt sur le port %d", 3000], now))).toEqual({
      t: "2026-12-15T18:00:00.000Z",
      level: "info",
      msg: "prêt sur le port 3000",
    });
  });
  it("une seule ligne, même avec des retours à la ligne", () => {
    expect(formatLogLine("warn", ["[x] a\nb"], now)).not.toContain("\n");
  });
  it("requête refusée : ni nom ni montant dans la ligne, mais le code et la contrainte (C13-028)", () => {
    const base = Object.assign(new Error('duplicate key "lea@exemple.test"'), {
      code: "23505",
      table: "employees",
      constraint: "employees_email_uq",
      detail: "Key (email)=(lea@exemple.test) already exists.",
    });
    const e = new DrizzleQueryError(
      'insert into "employees" ("first_name", "email") values ($1, $2)',
      ["Léa\nFictive", "lea@exemple.test"],
      base,
    );
    for (const args of [["[équipe]", e], [`[équipe] ${String(e)}`], ["[équipe] %s", e.stack]]) {
      const line = formatLogLine("error", args, now);
      expect(line).not.toMatch(/Léa|Fictive|lea@exemple/);
      expect(line).toContain('insert into \\"employees\\"');
    }
    const { err } = JSON.parse(formatLogLine("error", ["[équipe]", e], now));
    expect(err.db).toBe("23505 employees employees_email_uq");
    expect(err.stack).toMatch(/^at /);
  });
  it("ni adresse e-mail, ni clé de lien, ni texte reçu dans la ligne (C13-053)", () => {
    const smtp = new Error(
      "Can't send mail - all recipients were rejected: 550 5.1.1 <lea.fictive@exemple.test>: unknown",
    );
    let json: unknown;
    try {
      JSON.parse('Léa Fictive, "12 rue du Test"');
    } catch (e) {
      json = e;
    }
    for (const args of [
      ["[mail] envoi", smtp],
      [`[mail] ${smtp.message}`],
      ["[mail]", { rejected: ["lea.fictive@exemple.test"] }],
      ["[lecture]", json],
      ["[lien] https://exemple.test/signer?a=1&jeton=clefictive123"],
    ])
      expect(formatLogLine("error", args, now)).not.toMatch(/fictive|rue du Test/i);
    // Ce qui aide à corriger reste.
    expect(formatLogLine("error", ["[mail] envoi", smtp], now)).toContain("550 5.1.1");
    expect(formatLogLine("error", ["[lecture]", json], now)).toContain("is not valid JSON");
  });
  it("texte très long sans adresse : la ligne s'écrit sans attendre", () => {
    const debut = performance.now();
    formatLogLine("info", ["a".repeat(2_000_000)], now);
    formatLogLine("info", ["a@".repeat(1_000_000)], now);
    expect(performance.now() - debut).toBeLessThan(1_000);
  });
  it("ligne bornée à 8 000 caractères", () => {
    expect(formatLogLine("info", ["x".repeat(20_000)], now).length).toBeLessThanOrEqual(8_000);
  });
});
