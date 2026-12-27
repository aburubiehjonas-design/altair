/**
 * Carte du code (lot 5 de l'audit du code, v0.485) : mesure le dépôt au moment de la construction de l'image (Dockerfile)
 * ou à la demande (`pnpm code:map`). Lit les fichiers, ne les modifie jamais, n'ouvre aucune connexion. Le résultat
 * alimente la page Admin ALTAIR › Développeurs (`src/lib/platform/code-map.ts`).
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { plainTableRoles } from "./table-roles";
import type { CodeArea, CodeDoc, CodeMap, CodeModule } from "./code-map";

const CODE_EXT = /\.(ts|tsx|mjs|cjs|js|css|sh|yml)$/;
const SKIP_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "coverage",
  "test-results",
  "playwright-report",
  "models",
  "vendor",
]);

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const lineCount = (text: string) => (text.length === 0 ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));
const posix = (p: string) => p.split(sep).join("/");

type Measured = { path: string; lines: number; text: string };

function measure(root: string, dir: string, ext: RegExp): Measured[] {
  return walk(join(root, dir))
    .filter((f) => ext.test(f))
    .map((f) => {
      const text = readFileSync(f, "utf8");
      return { path: posix(relative(root, f)), lines: lineCount(text), text };
    });
}

const sum = (files: Measured[]) => files.reduce((n, f) => n + f.lines, 0);

/** Titre d'un document Markdown : premier titre « # », sinon le nom du fichier. */
export function markdownTitle(text: string, fallback: string): string {
  const m = /^#\s+(.+)$/m.exec(text);
  return m ? m[1]!.trim() : fallback;
}

/** Nombre de cas de test déclarés (`it(`, `test(`, y compris `.each`) dans un fichier Vitest. */
export function countTestCases(text: string): number {
  return (text.match(/(^|[^\w.])(it|test)(\.each\([^)]*\))?\(\s*["'`]/gm) ?? []).length;
}

const DISABLE = /\/[/*]\s*eslint-disable/;

/** Indicateurs de qualité mesurés sur un fichier TypeScript (commentaires seulement, pas le texte des chaînes). */
export function codeSignals(text: string) {
  const lines = text.split("\n");
  return {
    any: (text.match(/(:\s*any\b|\bas any\b|<any>)/g) ?? []).length,
    tsIgnore: (text.match(/\/[/*]\s*@ts-(ignore|expect-error|nocheck)/g) ?? []).length,
    eslintDisable: lines.filter((l) => DISABLE.test(l)).length,
    eslintDisableWithoutReason: lines.filter((l) => DISABLE.test(l) && !/ -- \S/.test(l)).length,
    todo: (text.match(/\b(TODO|FIXME|XXX)\b/g) ?? []).length,
    longLines: lines.filter((l) => l.length > 200).length,
  };
}

const AREAS: { key: string; label: string; role: string; dirs: string[]; ext?: RegExp; exclude?: string }[] = [
  {
    key: "ecrans",
    label: "Écrans du logiciel",
    role: "Pages des modules (App Router), une page par URL, actions serveur",
    dirs: ["src/app/(app)"],
  },
  {
    key: "public",
    label: "Pages publiques et API",
    role: "Site vitrine, connexion, liens envoyés aux clients, routes /api",
    dirs: ["src/app"],
    exclude: "src/app/(app)/",
  },
  {
    key: "composants",
    label: "Composants d'interface",
    role: "Design system (ui/), coquille de l'application (shell/), composants partagés",
    dirs: ["src/components"],
  },
  {
    key: "services",
    label: "Services métier",
    role: "Cas d'usage : permission → organisation → établissement → transaction → journal",
    dirs: ["src/lib/services"],
  },
  {
    key: "base",
    label: "Accès à la base",
    role: "Schéma Drizzle, connexion, isolation par organisation (RLS)",
    dirs: ["src/lib/db"],
  },
  {
    key: "bibliotheques",
    label: "Bibliothèques",
    role: "Moteur financier, intégrations, outils purs et testés",
    dirs: ["src/lib"],
    exclude: "src/lib/services/|src/lib/db/",
  },
  {
    key: "tests",
    label: "Tests",
    role: "Unitaires, intégration (vraie base) et parcours de bout en bout",
    dirs: ["tests"],
  },
  {
    key: "outils",
    label: "Outils, déploiement, applis",
    role: "Scripts, déploiement serveur, applications des stores (Capacitor), essais de charge",
    dirs: ["scripts", "deploy", "mobile", "loadtest", ".github"],
  },
  {
    key: "migrations",
    label: "Migrations SQL",
    role: "Une migration par évolution de la base, appliquée au déploiement",
    dirs: ["drizzle"],
    ext: /\.sql$/,
  },
  {
    key: "docs",
    label: "Documentation",
    role: "README, architecture, décisions, règles, exploitation",
    dirs: ["docs"],
    ext: /\.md$/,
  },
];

/** Mesure le dépôt situé dans `root`. Pur côté données : aucune écriture. */
export function buildCodeMap(root: string, now = new Date()): CodeMap {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string };
  const rootDocs = readdirSync(root)
    .filter((f) => f.endsWith(".md"))
    .map((f) => {
      const text = readFileSync(join(root, f), "utf8");
      return { path: f, lines: lineCount(text), text };
    });

  const areas: CodeArea[] = AREAS.map((a) => {
    const exclude = a.exclude ? new RegExp(`^(${a.exclude.replace(/[()]/g, "\\$&")})`) : null;
    let files = a.dirs.flatMap((d) => measure(root, d, a.ext ?? CODE_EXT));
    if (exclude) files = files.filter((f) => !exclude.test(f.path));
    if (a.key === "docs") files = [...rootDocs, ...files];
    return {
      key: a.key,
      label: a.label,
      role: a.role,
      paths: a.dirs.map((d) => `${d}/`),
      files: files.length,
      lines: sum(files),
    };
  });

  const appDir = join(root, "src/app/(app)");
  const modules: CodeModule[] = existsSync(appDir)
    ? readdirSync(appDir)
        .filter((n) => statSync(join(appDir, n)).isDirectory())
        .map((n) => {
          const files = measure(root, `src/app/(app)/${n}`, CODE_EXT);
          return {
            path: `/${n}`,
            pages: files.filter((f) => /\/page\.tsx$/.test(f.path)).length,
            files: files.length,
            lines: sum(files),
          };
        })
        .sort((a, b) => b.lines - a.lines)
    : [];

  const source = measure(root, "src", /\.(ts|tsx)$/);
  const signals = source.map((f) => codeSignals(f.text));
  const total = (k: keyof ReturnType<typeof codeSignals>) => signals.reduce((n, s) => n + s[k], 0);
  const testFiles = [
    ...measure(root, "tests/unit", /\.test\.ts$/),
    ...measure(root, "tests/integration", /\.test\.ts$/),
  ];
  const services = measure(root, "src/lib/services", /\.ts$/);

  const docs: CodeDoc[] = [...rootDocs, ...measure(root, "docs", /\.md$/)]
    .map((d) => ({ path: d.path, title: markdownTitle(d.text, d.path), lines: d.lines }))
    .sort((a, b) =>
      a.path.includes("/") === b.path.includes("/") ? a.path.localeCompare(b.path) : a.path.includes("/") ? 1 : -1,
    );

  return {
    generatedAt: now.toISOString(),
    version: pkg.version,
    areas,
    modules,
    largestServices: services
      .sort((a, b) => b.lines - a.lines)
      .slice(0, 8)
      .map((f) => ({ path: f.path, lines: f.lines })),
    measures: {
      sourceFiles: source.length,
      sourceLines: sum(source),
      pages: walk(join(root, "src/app")).filter((f) => /[\\/]page\.tsx$/.test(f)).length,
      services: services.length,
      testFiles: testFiles.length,
      testCases: testFiles.reduce((n, f) => n + countTestCases(f.text), 0),
      migrations: walk(join(root, "drizzle")).filter((f) => /\.sql$/.test(f)).length,
      any: total("any"),
      tsIgnore: total("tsIgnore"),
      eslintDisable: total("eslintDisable"),
      eslintDisableWithoutReason: total("eslintDisableWithoutReason"),
      todo: total("todo"),
      longLines: total("longLines"),
      bigFiles: source.filter((f) => f.lines > 800).length,
      rootDocs: rootDocs.length,
    },
    docs,
    tables: plainTableRoles(
      measure(root, "src/lib/db/schema", /\.ts$/)
        .map((f) => f.text)
        .join("\n"),
    ),
  };
}
