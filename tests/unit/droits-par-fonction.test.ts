/**
 * Chaque fonction de service qu'une page, une route ou une action appelle vérifie elle-même un droit, ou passe par une
 * fonction qui le fait (audit 360°, chantier 13, tour 63). Le test d'architecture regarde les fichiers qui écrivent ; ici c'est
 * fonction par fonction, lectures comprises. Vérifier l'établissement ou noter la personne au journal n'est pas vérifier un droit.
 *
 * Une nouvelle fonction qui échoue ici : ajoutez `assertPermission`, ou une ligne argumentée dans `SANS_DROIT`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SANS_DROIT: Record<string, string> = {
  "module-packs.ts#chooserSummary": "nom et adresse du restaurant de la personne, au choix des modules",
  "structure.ts#getOrganization": "nom de la société de la personne",
  "structure.ts#listEstablishments": "restaurants ouverts à la personne : c'est le menu du haut",
  "structure.ts#sameSiretName": "cherche dans les seuls restaurants ouverts à la personne",
  "administratif-board.ts#loadActivity": "terrasse, licence, musique : réglages d'affichage, page gardée",
  "administratif-objectifs-envois.ts#quizDaysOf": "jours du QCM, sans personne ni montant",
  "administratif-qcm.ts#myQuiz": "la personne elle-même (fiche reliée à son compte)",
  "administratif-qcm.ts#myQuizStatus": "la personne elle-même (fiche reliée à son compte)",
  "administratif-qcm.ts#submitMyQuiz": "la personne elle-même (fiche reliée à son compte)",
  "audit-journal.ts#visibleEstablishments": "restaurants ouverts à la personne",
  "sensitive-views.ts#recordSensitiveView": "note une lecture, ne rend rien",
  "feedback.ts#readScreenshot": "l'auteur de la demande ou la direction (loadItem)",
  "feedback.ts#unreadElsewhere":
    "les seules alertes de la personne, dans ses propres sociétés, avec ses droits de chacune",
  "notification-appareils.ts#removePushSubscription": "les seuls appareils de la personne",
  "scope.ts#coversAllEstablishments": "compare des périmètres, ne lit aucune donnée métier",
  "scope.ts#coversCompany": "compare des périmètres, ne lit aucune donnée métier",
  "price-import.ts#priceListThreshold": "seuil d'alerte des tarifs, page gardée",
  "stock-prix.ts#lastPricesUnchecked": "prix d'un inventaire, lus seulement après `stock.manage` dans la page",
  "valuation.ts#getValuationMethod": "méthode de calcul du stock, un réglage",
  "hour-bank.ts#hourBankEnabled": "option activée ou non",
  "my-money.ts#revenueSplit": "part cuisine et bar du chiffre d'affaires, page gardée par `finance.view`",
  "payroll-deductions.ts#pendingAdvanceCount": "un nombre, demandé seulement après `team.sensitive`",
  "invoice-detail.ts#getInvoiceEstablishment": "droit vérifié par `record`",
  "invoice-detail.ts#invoiceFile": "droit vérifié par `record`",
};

/** Un contrôle de droit, ou une lecture limitée à la personne elle-même. */
const CONTROLE =
  /\b(?:assert(?!NotAssistance)[A-Z]\w*|hasPermission|sees[A-Z]\w*|canRead[A-Z]\w*|requireWhole\w*|requireAll\w*|readableLevels|myEmployee)\(|\b(?:eq|inArray)\([^;]{0,80}ctx\.userId|\bctx\.role\b|===? ctx\.userId|ctx\.userId [!=]==?/;

interface Fonction {
  fichier: string;
  nom: string;
  exportee: boolean;
  contexte: boolean;
  corps: string;
}

const fichiers = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => path.join(dir, f));

/** Les fonctions de premier niveau d'un fichier, déclarées ou fléchées. */
function fonctionsDe(fichier: string, source: string): Fonction[] {
  const s = ts.createSourceFile(fichier, source, ts.ScriptTarget.Latest, true);
  const out: Fonction[] = [];
  const ajoute = (nom: string, exportee: boolean, f: ts.SignatureDeclaration & { body?: ts.Node }) =>
    out.push({
      fichier: path.basename(fichier),
      nom,
      exportee,
      contexte: f.parameters.some((p) => /^_?ctx$/.test(p.name.getText())),
      corps: f.body?.getText() ?? "",
    });
  s.forEachChild((n) => {
    const exportee =
      ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isFunctionDeclaration(n) && n.body && n.name) ajoute(n.name.text, exportee, n);
    if (ts.isVariableStatement(n))
      for (const d of n.declarationList.declarations)
        if (d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)))
          ajoute(d.name.getText(), exportee, d.initializer);
        // Fonction enveloppée (`recommenceSiDoublon(uneFois)`) : elle vérifie ce que vérifie la fonction donnée.
        else if (
          d.initializer &&
          ts.isCallExpression(d.initializer) &&
          d.initializer.expression.getText() === "recommenceSiDoublon" &&
          ts.isIdentifier(d.initializer.arguments[0]!)
        )
          out.push({
            fichier: path.basename(fichier),
            nom: d.name.getText(),
            exportee,
            contexte: true,
            corps: `${d.initializer.arguments[0]!.getText()}(ctx)`,
          });
  });
  return out;
}

/** Fonctions appelées par les écrans sans aucun contrôle de droit, ni chez elles ni chez celles qu'elles appellent. */
function sansControle(fonctions: readonly Fonction[], ecrans: string): string[] {
  const appelees = new Set([...ecrans.matchAll(/\b([A-Za-z_]\w*)\(/g)].map((m) => m[1]!));
  const parNom = new Map<string, Fonction[]>();
  for (const f of fonctions) parNom.set(f.nom, [...(parNom.get(f.nom) ?? []), f]);
  const gardees = new Set(fonctions.filter((f) => CONTROLE.test(f.corps)));
  const appels = new Map(
    fonctions.map((f) => [f, [...f.corps.matchAll(/\b([A-Za-z_]\w*)\(\s*ctx\b/g)].map((m) => m[1]!)]),
  );
  for (let avant = -1; avant !== gardees.size;) {
    avant = gardees.size;
    for (const f of fonctions)
      // Deux fonctions du même nom : il faut que toutes vérifient.
      if (!gardees.has(f) && appels.get(f)!.some((nom) => parNom.get(nom)?.every((g) => gardees.has(g))))
        gardees.add(f);
  }
  return fonctions
    .filter((f) => f.exportee && f.contexte && !gardees.has(f) && appelees.has(f.nom))
    .map((f) => `${f.fichier}#${f.nom}`)
    .sort();
}

describe("droit vérifié fonction par fonction (C13-158)", () => {
  const services = fichiers("src/lib/services").flatMap((f) => fonctionsDe(f, readFileSync(f, "utf8")));
  const ecrans = ["src/app", "src/components"]
    .flatMap(fichiers)
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");

  it("toute fonction appelée par une page vérifie un droit, ou figure dans la liste avec sa raison", () => {
    expect(services.filter((f) => f.exportee && f.contexte).length).toBeGreaterThan(1500);
    expect(sansControle(services, ecrans).filter((f) => !SANS_DROIT[f])).toEqual([]);
  });

  it("voit une lecture sans droit, même si l'établissement est vérifié ou la personne notée au journal", () => {
    const f = fonctionsDe(
      "essai.ts",
      `export async function nue(ctx: X, id: string) { await requireEstablishment(ctx, id); await writeAudit(tx, { userId: ctx.userId }); }
       export async function directe(ctx: X) { assertPermission(ctx, "team.view"); }
       export const indirecte = async (ctx: X) => directe(ctx);
       export async function jamaisAppelee(ctx: X) { return 1; }
       export const enveloppeSure = recommenceSiDoublon(directe);
       export const enveloppeNue = recommenceSiDoublon(nue);`,
    );
    expect(
      sansControle(
        f,
        "nue(s.ctx, id); directe(s.ctx); indirecte(s.ctx); enveloppeSure(s.ctx); enveloppeNue(s.ctx, id)",
      ),
    ).toEqual(["essai.ts#enveloppeNue", "essai.ts#nue"]);
  });
});
