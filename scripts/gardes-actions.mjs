#!/usr/bin/env node
/**
 * Gardes des arguments des actions serveur (K-864, v0.872).
 *
 * Pour chaque fichier « use server » de src/, chaque action exportée ramène en première ligne ses paramètres au type
 * attendu (`src/lib/web/action-args.ts`) : FormData → asForm, string → asText, string facultatif → asOptionalText,
 * string[] → asTexts, number → asNumber, boolean → asBoolean. Les paramètres « _… » (inutilisés) et les autres types
 * (objets, unions de mots) sont laissés tels quels.
 *
 *   node scripts/gardes-actions.mjs          pose les gardes manquantes (puis prettier sur les fichiers changés)
 *   node scripts/gardes-actions.mjs --check  liste les gardes manquantes, code 1 s'il en manque (test actions-arguments)
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOT = new URL("..", import.meta.url).pathname;
const CHECK = process.argv.includes("--check");
const HELPER = "@/lib/web/action-args";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

function isUseServerFile(sf) {
  const first = sf.statements[0];
  return (
    !!first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}

/** Garde attendue pour un paramètre, ou null. */
function guardFor(param, sf) {
  if (!ts.isIdentifier(param.name) || !param.type || param.dotDotDotToken) return null;
  const name = param.name.text;
  if (name.startsWith("_")) return null;
  const t = param.type.getText(sf).replace(/\s+/g, " ").trim();
  const optional = !!param.questionToken || !!param.initializer;
  if (t === "FormData") return optional ? null : { name, fn: "asForm" };
  if (t === "string")
    return { name, fn: optional && !param.initializer ? "asOptionalText" : "asText", init: param.initializer };
  if (t === "string | undefined" || t === "undefined | string") return { name, fn: "asOptionalText" };
  if (t === "string[]" || t === "Array<string>") return optional ? null : { name, fn: "asTexts" };
  if (t === "number") return optional ? null : { name, fn: "asNumber" };
  if (t === "boolean") return optional ? null : { name, fn: "asBoolean" };
  return null;
}

function guardLine(g, sf) {
  if (g.init) return `${g.name} = typeof ${g.name} === "string" ? ${g.name} : ${g.init.getText(sf)};`;
  return `${g.name} = ${g.fn}(${g.name});`;
}

function actionsOf(sf) {
  const out = [];
  for (const st of sf.statements) {
    const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isFunctionDeclaration(st) && st.body) out.push({ name: st.name?.text ?? "default", fn: st });
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) && init.body && ts.isBlock(init.body))
          out.push({ name: d.name.getText(sf), fn: init });
      }
  }
  return out;
}

const missing = [];
const changed = [];
for (const file of walk(join(ROOT, "src"))) {
  const text = readFileSync(file, "utf8");
  if (!text.includes("use server")) continue;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (!isUseServerFile(sf)) continue;
  const edits = [];
  const used = new Set();
  for (const { name, fn } of actionsOf(sf)) {
    const body = fn.body;
    const existing = body.statements.map((s) => s.getText(sf));
    for (const p of fn.parameters) {
      const g = guardFor(p, sf);
      if (!g) continue;
      const line = guardLine(g, sf);
      if (existing.includes(line)) {
        if (!g.init) used.add(g.fn);
        continue;
      }
      missing.push(`${relative(ROOT, file)} › ${name}(${g.name})`);
      if (!g.init) used.add(g.fn);
      edits.push({ pos: body.getStart(sf) + 1, line });
    }
  }
  if (CHECK || edits.length === 0) continue;
  let out = text;
  for (const e of edits.sort((a, b) => b.pos - a.pos)) out = out.slice(0, e.pos) + "\n" + e.line + out.slice(e.pos);
  // Import des gardes utilisées (fusionné avec un import existant du module).
  const fns = [...used].sort();
  const re = new RegExp(`import \\{([^}]*)\\} from "${HELPER}";`);
  const m = out.match(re);
  if (m) {
    const have = m[1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    out = out.replace(re, `import { ${[...new Set([...have, ...fns])].sort().join(", ")} } from "${HELPER}";`);
  } else if (fns.length) {
    const sf2 = ts.createSourceFile(file, out, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const imports = sf2.statements.filter((s) => ts.isImportDeclaration(s));
    const at = imports.length ? imports[imports.length - 1].getEnd() : sf2.statements[0].getEnd();
    out = out.slice(0, at) + `\nimport { ${fns.join(", ")} } from "${HELPER}";` + out.slice(at);
  }
  writeFileSync(file, out);
  changed.push(relative(ROOT, file));
}

if (CHECK) {
  if (missing.length) {
    console.log(
      `Gardes manquantes (${missing.length}) — lancer node scripts/gardes-actions.mjs :\n` + missing.join("\n"),
    );
    process.exit(1);
  }
  console.log("Toutes les actions serveur gardent leurs arguments.");
} else {
  console.log(`${missing.length} garde(s) posée(s) dans ${changed.length} fichier(s).`);
  if (changed.length) console.log(changed.join("\n"));
}
