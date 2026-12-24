import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * `changedByOther` lit le journal d'audit : un nom mal écrit ne prévient jamais personne, sans aucune erreur. Chaque couple
 * action + type demandé par un formulaire doit donc être vraiment écrit par un service.
 */
describe("fiche modifiée par une autre personne : noms du journal", () => {
  const files = (dir: string) => execFileSync("git", ["ls-files", dir], { encoding: "utf8" }).trim().split("\n");
  const services = files("src/lib/services").map((f) => readFileSync(f, "utf8"));
  const asked = files("src/app")
    .filter((f) => f.endsWith("actions.ts"))
    .flatMap((f) =>
      [
        ...readFileSync(f, "utf8").matchAll(/changedByOther\([\s\S]*?entityType: "([^"]+)"[\s\S]*?action: "([^"]+)"/g),
      ].map((m) => ({ type: m[1]!, action: m[2]! })),
    );

  it("couvre les dix-neuf fiches (deux façons de changer une fiche de poste)", () => expect(asked).toHaveLength(20));
  it.each(asked)("$action est écrit avec le type $type", ({ type, action }) => {
    // Forme courte du DUERP : `audit(tx, ctx, "action", "type", …)`, qui appelle `writeAudit` avec ces deux valeurs.
    const short = new RegExp(`\\baudit\\(\\s*tx,\\s*ctx,\\s*"${action.replace(".", "\\.")}",\\s*"${type}"`);
    // Étapes de vente et QCM : `change(ctx, établissement, "action", …)`, qui appelle `writeAudit` avec le type du fichier.
    const viaChange = new RegExp(
      `\\bchange\\(\\s*ctx,\\s*establishmentId,\\s*(enable \\? )?"${action.replace(".", "\\.")}"`,
    );
    const written = services.some(
      (s) =>
        short.test(s) ||
        (viaChange.test(s) && s.includes(`entityType: "${type}"`)) ||
        [...s.matchAll(/writeAudit\([\s\S]*?\}\);/g)].some(
          ([call]) => call.includes(`"${action}"`) && call.includes(`entityType: "${type}"`),
        ),
    );
    expect(written).toBe(true);
  });
});
