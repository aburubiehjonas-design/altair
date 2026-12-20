import type { ReleaseNote } from "./types";

/**
 * Lecture d'une fiche de version `versions/<version>.md` (audit de propreté du 20/12/2026, PR-03). Règles pures, sans
 * accès aux fichiers : le format est décrit dans versions/README.md.
 *
 * ```md
 * ---
 * version: 0.644.0
 * date: 2026-12-20
 * titre: Titre court pour la page Nouveautés
 * ---
 *
 * # Nouveautés
 * - Ce qui change pour l'utilisateur, en une phrase. → /nouveautes
 *
 * # Corrigé
 * - Facultatif : ce qui a été réparé.
 *
 * # Détail technique
 * Texte libre pour les développeurs (ancien CHANGELOG.md).
 * ```
 */
export type VersionFile = { note: ReleaseNote; detail: string };

export const SEMVER = /^\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Lien facultatif en fin de ligne : « → /chemin » (adresse interne seulement). */
const LINK = /\s+→\s+(\/[^\s]*)$/;

export class VersionFileError extends Error {}

export function parseVersionFile(source: string, fileName = "versions/?.md"): VersionFile {
  const fail = (why: string): never => {
    throw new VersionFileError(`${fileName} : ${why}`);
  };
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") fail("doit commencer par « --- » (en-tête version, date, titre)");
  const close = lines.indexOf("---", 1);
  if (close < 0) fail("en-tête non fermé par « --- »");

  const meta: Record<string, string> = {};
  for (const l of lines.slice(1, close)) {
    if (!l.trim()) continue;
    const m = /^([a-z]+):\s*(.*)$/.exec(l.trim());
    if (!m) fail(`ligne d'en-tête illisible « ${l} »`);
    meta[m![1]!] = m![2]!.trim();
  }
  const version = meta.version ?? "";
  const date = meta.date ?? "";
  const title = meta.titre ?? "";
  if (!SEMVER.test(version)) fail(`version « ${version} » invalide (ex. 0.644.0)`);
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) fail(`date « ${date} » invalide (AAAA-MM-JJ)`);
  if (!title) fail("titre manquant");

  const sections = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const l of lines.slice(close + 1)) {
    const h = /^# (.+)$/.exec(l);
    if (h) {
      const name = h[1]!.trim();
      if (sections.has(name)) fail(`section « ${name} » en double`);
      current = [];
      sections.set(name, current);
    } else if (current) current.push(l);
    else if (l.trim()) fail("texte avant la première section « # Nouveautés »");
  }
  for (const name of sections.keys())
    if (!["Nouveautés", "Corrigé", "Détail technique"].includes(name)) fail(`section « ${name} » inconnue`);

  const bullets = (name: string) => {
    const out: string[] = [];
    for (const l of sections.get(name) ?? []) {
      if (!l.trim()) continue;
      if (l.startsWith("- ")) out.push(l.slice(2).trim());
      else if (/^\s+\S/.test(l) && out.length) out[out.length - 1] += ` ${l.trim()}`;
      else fail(`« ${name} » : une puce « - » par ligne (ligne « ${l} »)`);
    }
    return out;
  };

  const highlights = bullets("Nouveautés").map((t) => {
    const m = LINK.exec(t);
    return m ? { text: t.slice(0, m.index).trim(), href: m[1]! } : { text: t };
  });
  if (!highlights.length) fail("au moins une ligne dans « # Nouveautés »");
  const fixes = bullets("Corrigé");
  const detail = (sections.get("Détail technique") ?? []).join("\n").trim();

  return { note: { version, date, title, highlights, ...(fixes.length ? { fixes } : {}) }, detail };
}

/** Ordre des versions : la plus récente d'abord. */
export function compareVersionsDesc(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (y[i] ?? 0) - (x[i] ?? 0);
  return 0;
}
