/**
 * Relève les messages d'erreur d'ALTAIR dans le code et les range dans `src/lib/help/messages-rouges.json` : l'aide n'explique
 * que ce qui ressemble vraiment à l'un d'eux (tour 170). À relancer de temps en temps : `pnpm tsx scripts/messages-rouges.ts`.
 * Un message trop récent n'est simplement pas reconnu.
 */
import { globSync, readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";

/** Texte d'une chaîne, avec « … » à la place de ce qui change (nom, date, nombre). */
function texte(node: ts.Expression | undefined): string[] {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node)) {
    return [node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join("")];
  }
  if (ts.isConditionalExpression(node)) return [...texte(node.whenTrue), ...texte(node.whenFalse)];
  if (ts.isParenthesizedExpression(node)) return texte(node.expression);
  return [];
}

const messages = new Set<string>();
for (const file of globSync("src/**/*.{ts,tsx}")) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && /Error$/.test(node.expression.getText(source))) {
      for (const a of node.arguments ?? []) texte(a).forEach((x) => messages.add(x));
    } else if (ts.isPropertyAssignment(node) && /^(?:error|erreur|message)$/.test(node.name.getText(source))) {
      texte(node.initializer).forEach((x) => messages.add(x));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
const lus = [...messages]
  .map((m) => m.replace(/\s+/g, " ").trim())
  .filter((m) => /^[A-ZÀ-ÖØ-Þ…«\d]/.test(m) && /[a-zà-ÿ]{3}/.test(m) && (m.match(/\p{L}{2,}/gu) ?? []).length >= 2);
const liste = [...new Set(lus)].sort((a, b) => a.localeCompare(b, "fr"));
writeFileSync("src/lib/help/messages-rouges.json", `${JSON.stringify(liste, null, 2)}\n`);
process.stdout.write(`${liste.length} messages\n`);
