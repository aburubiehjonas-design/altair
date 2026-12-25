import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * Audit 360°, chantier 12, tour 30 (C12-107) : un changement et sa ligne de journal vont dans la même transaction. Écrits l'un
 * après l'autre, une coupure entre les deux gardait le changement sans trace. Une fonction ci-dessous a une raison écrite.
 */
const RAISONS: Record<string, string> = {
  "account/account.ts completeMfaLogin":
    "essai compté avant de vérifier le code : il doit rester même si la suite échoue",
  "account/account.ts confirmAdminCode":
    "code consommé même si la suite échoue ; la ligne de journal décrit un code refusé",
  "account/signup.ts confirmSignupEmail":
    "essai compté avant de vérifier le mot de passe : il reste même si la suite échoue",
  "core/auth.ts login": "essais ratés comptés à part ; compte et session écrits dans leur propre transaction",
  "marketing/google-posts-brouillons.ts generateGooglePostDrafts":
    "les deux lignes parlent de deux établissements ou de deux étapes",
  "marketing/social-connexion.ts saveMetaConnectionUneFois": "appel à Meta entre l'enregistrement et le résultat",
  "marketing/social-connexion.ts activeConnection": "Instagram retrouvé seul : la ligne ne fait que le signaler",
  "marketing/social-envoi.ts runSocialPublisher": "appels à Meta entre les étapes",
  "purchasing/supplier-package.ts importSupplierPackage":
    "chaque fournisseur est journalisé ; la ligne finale résume l'import",
  "team/clock-validation.ts runClockAutoApply":
    "report repris à la passe suivante tant que la journée n'est pas marquée",
};

const CONNEXION = /^(dbx|db|defaultDb)$/;
const fichiers = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? fichiers(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : [],
  );

/** Fonctions qui écrivent puis journalisent hors transaction, une par fonction de premier niveau. */
function separes(source: string): string[] {
  const sf = ts.createSourceFile("s.ts", source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  for (const st of sf.statements) {
    const nom = ts.isFunctionDeclaration(st)
      ? st.name?.text
      : ts.isVariableStatement(st)
        ? st.declarationList.declarations[0]?.name.getText(sf)
        : undefined;
    if (!nom) continue;
    let ecrit = false,
      separe = false;
    const voir = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const f = n.expression;
        if (ts.isPropertyAccessExpression(f)) {
          if (f.name.text === "transaction") return;
          if (["insert", "update", "delete"].includes(f.name.text) && CONNEXION.test(f.expression.getText(sf)))
            ecrit = true;
        } else if (f.getText(sf) === "writeAudit" && CONNEXION.test(n.arguments[0]?.getText(sf) ?? "") && ecrit)
          separe = true;
      }
      ts.forEachChild(n, voir);
    };
    voir(st);
    if (separe) out.push(nom);
  }
  return out;
}

describe("journal écrit avec le changement", () => {
  it("le repérage voit une écriture suivie de son journal, et pas une transaction", () => {
    expect(separes(`async function a() { await dbx.update(t); await writeAudit(dbx, {}); }`)).toEqual(["a"]);
    expect(
      separes(
        `async function b() { await dbx.transaction(async (tx) => { await tx.update(t); await writeAudit(tx, {}); }); }`,
      ),
    ).toEqual([]);
  });

  it("chaque service les écrit dans la même transaction, ou a une raison écrite", () => {
    const base = join("src", "lib", "services");
    const trouves = fichiers(base).flatMap((f) =>
      separes(readFileSync(f, "utf8")).map((nom) => `${f.slice(base.length + 1).replaceAll("\\", "/")} ${nom}`),
    );
    expect(trouves.sort()).toEqual(Object.keys(RAISONS).sort());
  });
});
