import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
        ...readFileSync(f, "utf8").matchAll(
          /changedByOther\([\s\S]*?entityType: "([^"]+)"[\s\S]*?action: (\[[^\]]+\]|"[^"]+")/g,
        ),
      ].flatMap((m) => [...m[2]!.matchAll(/"([^"]+)"/g)].map((a) => ({ type: m[1]!, action: a[1]! }))),
    );

  it("couvre chaque fiche gardée", () => expect(asked).toHaveLength(51));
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

  // Sans le champ caché du formulaire, l'action ne sait pas depuis quand la fiche est ouverte et ne prévient jamais (C12-057).
  const gardees = files("src/app")
    .filter((f) => f.endsWith("actions.ts"))
    .flatMap((f) =>
      readFileSync(f, "utf8")
        .split(/^export async function /m)
        .slice(1)
        .filter((corps) => corps.includes("changedByOther("))
        .map((corps) => /^\w+/.exec(corps)![0]),
    );
  const ecrans = files("src")
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => {
      const s = readFileSync(f, "utf8");
      // Un formulaire rangé en morceaux : son état, avec l'action, est dans « ./<nom>-etat.ts ».
      const etats = [...s.matchAll(/from "\.\/([\w-]+-etat)"/g)].map(([, n]) =>
        readFileSync(join(dirname(f), `${n}.ts`), "utf8"),
      );
      return { f, s: [s, ...etats].join("\n") };
    });
  it.each(gardees)("%s : son formulaire envoie le temps écoulé", (action) => {
    const formulaires = ecrans.filter(({ s }) => new RegExp(`\\b${action}\\b`).test(s));
    expect(formulaires.length).toBeGreaterThan(0);
    expect(
      formulaires.filter(({ s }) => s.includes("<OpenedSince") || s.includes("loadedAt={")).length,
    ).toBeGreaterThan(0);
  });
});
