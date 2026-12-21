/**
 * Alim'confiance (v0.764) : résultats des contrôles sanitaires officiels (DGAL, ministère de l'Agriculture), jeu
 * `export_alimconfiance` sur dgal.opendatasoft.com, API Explore v2.1, sans clé, Licence Ouverte (Etalab).
 * Relu par un appel réel le 21/12/2026 : 70 557 contrôles, 12 mois glissants (22/12/2025 → 18/12/2026), filtre par SIRET.
 * Fonctions pures : l'appel réseau est dans src/lib/services/haccp/alimconfiance.ts.
 */

export const ALIMCONFIANCE_API =
  "https://dgal.opendatasoft.com/api/explore/v2.1/catalog/datasets/export_alimconfiance/records";
export const ALIMCONFIANCE_PAGE = "https://alim-confiance.gouv.fr/";
export const ALIMCONFIANCE_CREDIT = "Alim'confiance, ministère de l'Agriculture (Licence Ouverte)";

/** Les 4 niveaux d'hygiène publiés (code `app_code_synthese_eval_sanit`). */
export const HYGIENE_LEVELS: Record<number, { label: string; tone: "success" | "warning" | "danger" }> = {
  1: { label: "Très satisfaisant", tone: "success" },
  2: { label: "Satisfaisant", tone: "success" },
  3: { label: "À améliorer", tone: "warning" },
  4: { label: "À corriger de manière urgente", tone: "danger" },
};

/** SIRET exploitable (14 chiffres) ; null sinon (jamais de recherche par nom, trop d'homonymes). */
export function cleanSiret(v: string | null | undefined): string | null {
  const s = (v ?? "").replace(/\s/g, "");
  return /^\d{14}$/.test(s) ? s : null;
}

/** URL de lecture des contrôles d'un SIRET, du plus récent au plus ancien. */
export function alimconfianceUrl(siret: string): string {
  const q = new URLSearchParams({
    where: `siret="${siret}"`,
    order_by: "date_inspection desc",
    limit: "20",
    select:
      "numero_inspection,siret,date_inspection,app_code_synthese_eval_sanit,synthese_eval_sanit,libelle_etablissement,adresse_activite,code_postal,libelle_commune",
  });
  return `${ALIMCONFIANCE_API}?${q.toString()}`;
}

export interface Inspection {
  inspectionNumber: string;
  siret: string;
  inspectedOn: string;
  level: number;
  levelLabel: string;
  publishedName: string | null;
  publishedAddress: string | null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Contrôles lus dans une réponse de l'API ; une ligne incomplète (sans numéro, date ou niveau 1 à 4) est ignorée. */
export function parseAlimconfiance(json: unknown): Inspection[] {
  const results = (json as { results?: unknown })?.results;
  if (!Array.isArray(results)) return [];
  const out: Inspection[] = [];
  for (const r of results as Record<string, unknown>[]) {
    const num = str(r.numero_inspection),
      siret = cleanSiret(str(r.siret)),
      date = str(r.date_inspection)?.slice(0, 10) ?? null,
      level = Number(r.app_code_synthese_eval_sanit);
    if (!num || !siret || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !HYGIENE_LEVELS[level]) continue;
    const address = [str(r.adresse_activite), [str(r.code_postal), str(r.libelle_commune)].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", ");
    out.push({
      inspectionNumber: num,
      siret,
      inspectedOn: date,
      level,
      levelLabel: HYGIENE_LEVELS[level]!.label,
      publishedName: str(r.libelle_etablissement),
      publishedAddress: address || null,
    });
  }
  return out;
}
