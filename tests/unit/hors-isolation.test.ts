import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** Fonctions qui reçoivent la transaction de l'appelant, avec la raison. */
const PERMIS: Record<string, string> = {
  "src/lib/services/core/notification-appareils.ts":
    "appareils du compte ; l'appelant ouvre sa transaction hors isolation",
  "src/lib/services/billing/offer.ts": "confirmation d'une inscription et tâche de fond : aucun restaurant lié",
};

/** Lignes où `withoutTenant` se sert d'un `tx` ouvert avant lui : sans effet, la transaction garde son isolation. */
function sansEffet(code: string): number[] {
  const sf = ts.createSourceFile("x.ts", code, ts.ScriptTarget.Latest, true);
  const out: number[] = [];
  const dehors = (n: ts.Node, connu: boolean): boolean => {
    if (ts.isFunctionLike(n) && n.parameters.some((p) => p.name.getText() === "tx")) connu = true;
    if (ts.isIdentifier(n) && n.text === "tx" && !connu) return true;
    return !!ts.forEachChild(n, (c) => dehors(c, connu) || undefined);
  };
  const lire = (n: ts.Node) => {
    if (ts.isCallExpression(n) && n.expression.getText() === "withoutTenant")
      if (n.arguments.some((a) => dehors(a, false))) out.push(sf.getLineAndCharacterOfPosition(n.getStart()).line + 1);
    ts.forEachChild(n, lire);
  };
  lire(sf);
  return out;
}

describe("sortir de l'isolation d'un restaurant (C13-219)", () => {
  it("`withoutTenant` entoure la transaction, jamais une lecture dans une transaction déjà ouverte", () => {
    expect(sansEffet("f(async (tx) => { await withoutTenant(() => tx.select()); })")).toEqual([1]);
    expect(sansEffet("withoutTenant(() => dbx.transaction(async (tx) => tx.select()))")).toEqual([]);
    const fichiers = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => path.posix.join("src", f.split(path.sep).join("/")));
    const fautes = fichiers.flatMap((f) => {
      const code = readFileSync(f, "utf8");
      return code.includes("withoutTenant(") && !PERMIS[f] ? sansEffet(code).map((l) => `${f}:${l}`) : [];
    });
    expect(fautes, "mettre `withoutTenant` autour de `dbx.transaction`").toEqual([]);
  });
});
