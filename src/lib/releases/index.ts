import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ARCHIVED_RELEASES } from "./archive";
import type { ReleaseNote } from "./types";
import { compareVersionsDesc, parseVersionFile, SEMVER } from "./version-file";
import { dateFr } from "@/lib/format/premier-du-mois";

/**
 * Notes de version (page « Nouveautés »), la plus récente en premier.
 *
 * Depuis la v0.644 (audit de propreté du 20/12/2026, PR-03), chaque version a sa propre fiche `versions/<version>.md`,
 * lue au démarrage du serveur : deux lots préparés en même temps n'écrivent plus dans le même fichier, donc plus de
 * conflit sur les Nouveautés ni sur le journal. Les versions jusqu'à la v0.643.1 restent dans `archive.ts`, figées.
 * Le test `tests/unit/releases.test.ts` vérifie que chaque fiche se lit et que la version de package.json est la première.
 */
export type { ReleaseNote } from "./types";

/** Dossier des fiches : à la racine du dépôt en développement, copié à côté du serveur dans l'image (Dockerfile). */
export const VERSIONS_DIR = "versions";

/**
 * Fiches de `versions/`. `strict` (tests) : la première fiche illisible arrête tout. Sinon (serveur) une fiche
 * illisible est écartée et signalée dans le journal, pour qu'une faute de frappe ne bloque jamais l'application.
 */
export function loadVersionFiles(dir = join(/* turbopackIgnore: true */ process.cwd(), VERSIONS_DIR), strict = true) {
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".md") && SEMVER.test(n.slice(0, -3)));
  } catch {
    return [];
  }
  return names.sort().flatMap((n) => {
    try {
      const file = parseVersionFile(readFileSync(join(dir, n), "utf8"), `${VERSIONS_DIR}/${n}`);
      if (`${file.note.version}.md` !== n)
        throw new Error(
          `${VERSIONS_DIR}/${n} : la version de l'en-tête (${file.note.version}) doit être le nom du fichier`,
        );
      return [file];
    } catch (e) {
      if (strict) throw e;
      console.error("[nouveautes] fiche de version écartée", e);
      return [];
    }
  });
}

function loadReleases(): readonly ReleaseNote[] {
  const fromFiles = loadVersionFiles(undefined, false).map((f) => f.note);
  const all = [...fromFiles, ...(ARCHIVED_RELEASES as readonly ReleaseNote[])];
  return all.sort((a, b) => compareVersionsDesc(a.version, b.version));
}

export const RELEASES: readonly ReleaseNote[] = loadReleases();

export const CURRENT_RELEASE: ReleaseNote = RELEASES[0]!;
export function formatReleaseDate(iso: string) {
  return dateFr({ dateStyle: "long", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

/** Un palier regroupe les versions d'une même dizaine (ex. 0.240 à 0.249). */
export type ReleaseTier = {
  /** Clé stable, ex. « 0.24 ». */
  key: string;
  /** Libellé affiché, ex. « Versions 0.240 à 0.249 ». */
  label: string;
  releases: ReleaseNote[];
  /** Dates AAAA-MM-JJ de la plus ancienne et de la plus récente version du palier. */
  from: string;
  to: string;
};

/** Paliers affichés par page sur la page « Nouveautés » (demande du porteur, 07/12/2026). */
export const RELEASE_TIERS_PER_PAGE = 10;

/**
 * Regroupe les notes (déjà triées de la plus récente à la plus ancienne) par palier
 * de dix versions mineures : 0.250–0.259, 0.240–0.249, … L'ordre est conservé.
 */
export function groupReleasesByTier(releases: readonly ReleaseNote[]): ReleaseTier[] {
  const tiers: ReleaseTier[] = [];
  for (const r of releases) {
    const [major = "0", minor = "0"] = r.version.split(".");
    const start = Math.floor(Number(minor) / 10) * 10;
    const key = `${major}.${start / 10}`;
    let tier = tiers[tiers.length - 1];
    if (!tier || tier.key !== key) {
      tier = {
        key,
        label: `Versions ${major}.${start} à ${major}.${start + 9}`,
        releases: [],
        from: r.date,
        to: r.date,
      };
      tiers.push(tier);
    }
    tier.releases.push(r);
    if (r.date < tier.from) tier.from = r.date;
    if (r.date > tier.to) tier.to = r.date;
  }
  return tiers;
}

/** Découpe les paliers en pages ; la page demandée est ramenée entre 1 et le nombre de pages. */
export function paginateReleaseTiers(
  tiers: readonly ReleaseTier[],
  requested: unknown,
  perPage = RELEASE_TIERS_PER_PAGE,
) {
  const pages = Math.max(1, Math.ceil(tiers.length / perPage));
  const n = typeof requested === "string" ? Number.parseInt(requested, 10) : NaN;
  const page = Math.min(pages, Math.max(1, Number.isFinite(n) ? n : 1));
  return { page, pages, tiers: tiers.slice((page - 1) * perPage, page * perPage) };
}
