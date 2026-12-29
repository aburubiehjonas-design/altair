import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@/lib/db/schema";
import { sansFichiers } from "@/lib/db/sans-fichiers";

/**
 * C12-094 : `.select()` rapporte aussi les fichiers (`bytea`) de la ligne. Chaque ouverture du planning relisait son PDF, la
 * page des nuisibles relisait le plan et toutes les signatures. Une lecture qui a besoin du fichier est déclarée ici.
 */
const AVEC_FICHIER: Record<string, string> = {
  "finance/business-docs.ts businessDocuments": "remplacement : l'ancien fichier devient une version",
  "finance/business-docs-lecture.ts businessDocumentVersions": "téléchargement",
  "haccp/haccp-archive.ts haccpEstablishmentArchives": "téléchargement",
  "haccp/haccp-archive.ts haccpImportBatches": "PDF importé recopié dans l'archive",
  "haccp/haccp-import-relecture.ts haccpImportBatches": "fichier importé relu une fois par le planificateur",
  "haccp/haccp-livraisons.ts receptionControlPhotos": "photo copiée sur le contrôle corrigé",
  "haccp/pest-control.ts pestControlVisits": "signature comparée ou enregistrée",
  "marketing/google-posts-envoi.ts googlePosts": "envoi de l'image à Google",
  "marketing/group-bookings.ts groupBookings": "PDF relu pour compléter le groupe",
  "marketing/social-engagement.ts socialPosts": "copie d'une publication, un geste",
  "purchasing/product-photo-store.ts productPhotos": "la photo elle-même",
  "purchasing/supplier-package.ts supplierLogos": "export des logos",
  "purchasing/supplier-package.ts purchaseFamilies": "export des images",
  "team/clock-preuves.ts clockEventSignatures": "la signature elle-même",
  "team/clock-preuves.ts clockEventPhotos": "la photo elle-même",
  "team/employee-fichiers.ts employeeFiles": "téléchargement",
  "team/papiers-depart.ts employeeFiles": "pièce jointe d'un e-mail, un geste de la direction",
  "team/payslip-batches.ts payslipBatches": "découpe du PDF",
  "team/signatures-commun.ts signatureRequests": "document à signer, un geste de la direction",
  "team/signatures-signataire.ts signatureRequests": "document à signer",
  "team/team-development.ts employeeReviews": "fiche d'entretien, un geste",
};

const FICHIERS = new Set(
  Object.entries(schema)
    .filter(([, t]) => is(t, PgTable) && Object.values(getTableColumns(t)).some((c) => c.getSQLType() === "bytea"))
    .map(([nom]) => nom),
);
const RACINE = join(process.cwd(), "src/lib/services");
const sources = (readdirSync(RACINE, { recursive: true }) as string[]).filter((f) => f.endsWith(".ts"));

/**
 * Un nom court peut venir d'un fichier voisin (`import { P } from "…/google-posts-commun"`) : sa définition est relue
 * là-bas et placée en tête, sinon ranger un service en plusieurs fichiers rendrait ce contrôle aveugle.
 */
function avecNomsImportes(source: string): string {
  const noms: string[] = [];
  for (const [, liste, voisin] of source.matchAll(/import \{([^}]*)\} from "@\/lib\/services\/([\w/-]+)"/g)) {
    const chemin = join(RACINE, `${voisin}.ts`);
    if (!existsSync(chemin)) continue;
    const la = readFileSync(chemin, "utf8");
    for (const brut of liste!.split(",")) {
      const [nom, local] = brut.trim().split(/\s+as\s+/);
      const def = nom && new RegExp(`\\b${nom}\\s*=\\s*schema\\.(\\w+)\\b`).exec(la);
      if (def) noms.push(`${local ?? nom} = schema.${def[1]};`);
    }
  }
  return `${noms.join("\n")}\n${source}`;
}

/** Tables à fichiers lues en entier : `.select().from(T)`, sa jointure, `.select({ x: T })`, ou `.returning()` après une écriture. */
function lectures(source: string): Set<string> {
  // Un même nom court (S, V…) sert à plusieurs tables dans un fichier : la dernière définition avant la lecture compte.
  const alias = [...source.matchAll(/(\w+)\s*=\s*schema\.(\w+)\b/g)].map((m) => ({
    nom: m[1]!,
    table: m[2]!,
    a: m.index,
  }));
  const out = new Set<string>();
  const vue = (x: string, a: number) => {
    const [n, b, c] = x.split(".");
    const t =
      n === "schema" ? (c ? undefined : b) : b ? undefined : alias.findLast((d) => d.nom === n && d.a < a)?.table;
    if (t && FICHIERS.has(t)) out.add(t);
  };
  for (const m of source.matchAll(/\.select(?:Distinct)?\(\)\s*\.from\(([\w.]+)\)(?=([^;]*))/g)) {
    vue(m[1]!, m.index);
    for (const [, t] of m[2]!.matchAll(/^\s*\.(?:inner|left)Join\(([\w.]+),/gm)) vue(t!, m.index);
  }
  for (const m of source.matchAll(
    /\.(?:insert|update|delete)\(([\w.]+)\)((?:(?!;|\.(?:insert|update|delete)\()[^])*?)\.returning\(\)/g,
  ))
    vue(m[1]!, m.index);
  for (const m of source.matchAll(/\.select\(\{([^;]*?)\}\)\s*\.from\(/g))
    for (const [, t] of m[1]!.matchAll(/\b\w+: ([\w.]+)\s*(?=,|$)/g)) vue(t!, m.index);
  return out;
}

describe("un fichier n'est lu en base que pour servir", () => {
  const vues = sources.flatMap((f) =>
    [...lectures(avecNomsImportes(readFileSync(join(RACINE, f), "utf8")))].map(
      (t) => `${f.replaceAll("\\", "/")} ${t}`,
    ),
  );

  it("chaque lecture d'une ligne avec son fichier est voulue", () => {
    expect(vues.filter((v) => !(v in AVEC_FICHIER))).toEqual([]);
    // Une exception devenue inutile est retirée de la liste.
    expect(Object.keys(AVEC_FICHIER).filter((v) => !vues.includes(v))).toEqual([]);
  });

  it("sansFichiers retire les fichiers et rien d'autre", () => {
    expect(getTableName(schema.planningWeeks)).toBe("planning_weeks");
    const toutes = Object.keys(getTableColumns(schema.planningWeeks));
    expect(toutes.filter((c) => !(c in sansFichiers(schema.planningWeeks)))).toEqual(["publishedPdf"]);
  });
});
