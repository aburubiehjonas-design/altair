/**
 * Lecture de la carte du code pour la page Admin ALTAIR › Développeurs (v0.485). Le fichier est produit au build de
 * l'image (`pnpm code:map`, voir le Dockerfile) : il n'est jamais commité. Absent (développement local sans
 * `pnpm code:map`) ou illisible : `null`, et la page affiche « Donnée manquante » au lieu d'inventer des chiffres.
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

export type CodeArea = { key: string; label: string; role: string; paths: string[]; files: number; lines: number };
export type CodeModule = { path: string; pages: number; files: number; lines: number };
export type CodeDoc = { path: string; title: string; lines: number };
export type CodeMeasures = {
  sourceFiles: number;
  sourceLines: number;
  pages: number;
  services: number;
  testFiles: number;
  testCases: number;
  migrations: number;
  any: number;
  tsIgnore: number;
  eslintDisable: number;
  eslintDisableWithoutReason: number;
  todo: number;
  longLines: number;
  bigFiles: number;
  rootDocs: number;
};
export type CodeMap = {
  generatedAt: string;
  version: string;
  areas: CodeArea[];
  modules: CodeModule[];
  largestServices: { path: string; lines: number }[];
  measures: CodeMeasures;
  docs: CodeDoc[];
  /** À quoi sert chaque table de la base (absent d'une carte produite avant le 27/12/2026). */
  tables?: Record<string, string>;
};

/** Nom du fichier produit par `pnpm code:map` (à la racine de l'application, ou `ALTAIR_CODE_MAP`). */
export const CODE_MAP_FILE = "code-map.json";

function isCodeMap(v: unknown): v is CodeMap {
  if (!v || typeof v !== "object") return false;
  const m = v as Partial<CodeMap>;
  return (
    typeof m.generatedAt === "string" &&
    typeof m.version === "string" &&
    Array.isArray(m.areas) &&
    Array.isArray(m.modules) &&
    Array.isArray(m.docs) &&
    !!m.measures &&
    typeof m.measures.sourceLines === "number"
  );
}

/** Carte du code de la version en ligne, ou `null` si elle n'a pas été produite. */
export async function loadCodeMap(file = process.env.ALTAIR_CODE_MAP || CODE_MAP_FILE): Promise<CodeMap | null> {
  try {
    const parsed: unknown = JSON.parse(
      await readFile(isAbsolute(file) ? file : join(/* turbopackIgnore: true */ process.cwd(), file), "utf8"),
    );
    return isCodeMap(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Rôle de chaque table, vide si la carte n'a pas été produite. */
export const loadTableRoles = async (): Promise<Record<string, string>> => (await loadCodeMap())?.tables ?? {};

/** Lien vers un fichier du dépôt public. */
export const repoUrl = (path: string) =>
  `https://github.com/aburubiehjonas-design/altair/blob/main/${path.split("/").map(encodeURIComponent).join("/")}`;

/** Documents rangés par dossier, la racine d'abord : 71 lignes à la suite ne se lisaient pas. */
export function docGroups(docs: CodeDoc[]): [string, CodeDoc[]][] {
  const groups = new Map<string, CodeDoc[]>();
  for (const d of docs) {
    const folder = d.path.includes("/") ? d.path.slice(0, d.path.lastIndexOf("/") + 1) : "Racine du projet";
    groups.set(folder, [...(groups.get(folder) ?? []), d]);
  }
  return [...groups].sort(([a], [b]) =>
    a.startsWith("Racine") ? -1 : b.startsWith("Racine") ? 1 : a.localeCompare(b),
  );
}
