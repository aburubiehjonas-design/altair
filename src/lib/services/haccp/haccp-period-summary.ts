/**
 * Synthèse HACCP d'une période (nombre d'enregistrements, écarts, refroidissements, actions correctives), lue par le
 * lien contrôleur et par le plan de maîtrise sanitaire. Fichier à part depuis la v0.620 (audit d'architecture ARC-08) :
 * haccp-pms, haccp-seal et haccp-inspector-share ne s'importent plus en boucle.
 * Interne : l'appelant a vérifié les droits et l'établissement.
 */
import { parisDayBetween } from "@/lib/db/paris-day";
import { serviceDayBetween } from "@/lib/db/service-day";
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { HaccpError } from "@/lib/haccp/errors";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type HaccpShareCount = { label: string; total: number; nonConform: number | null };
/**
 * Refroidissements terminés : combien mesurés sous la cible, durée médiane et maximale de sortie de zone de danger, hors
 * délai (C01-021 : le jugement gardé au registre, à la seconde, et non la durée arrondie à la minute).
 */
export type HaccpCoolingSummary = {
  done: number;
  measured: number;
  /** Commencés sur la période et sans mesure de fin (C01-345). */
  unfinished: number;
  maxMinutes: number | null;
  medianMinutes: number | null;
  late: number;
};

/** Synthèse de la période : nombre d'enregistrements et d'écarts par rubrique (annulés exclus), actions correctives. */
export async function haccpPeriodSummary(
  organizationId: string,
  establishmentId: string,
  period: { from: string; to: string },
  dbx: DB = defaultDb,
) {
  if (!DAY_RE.test(period.from) || !DAY_RE.test(period.to)) throw new HaccpError("Période invalide.");
  // Noms de colonnes fixes (ci-dessous) ; dates passées en paramètres (vérifiées au format AAAA-MM-JJ juste au-dessus).
  // Mêmes jours que les registres : la journée HACCP (4 h à 4 h), sauf l'historique importé.
  const CALENDAR = ["occurred_at"];
  const between = (col: string) =>
    // Un passage de prestataire est noté au jour, sans heure.
    col === "visit_on"
      ? sql`visit_on BETWEEN ${period.from}::date AND ${period.to}::date`
      : (CALENDAR.includes(col) ? parisDayBetween : serviceDayBetween)(sql.raw(col), period.from, period.to);
  const q = async (table: string, at: string, nc: string | null, extra: string | null) => {
    const r =
      await dbx.execute(sql`SELECT count(*)::int AS total, ${nc ? sql.raw(`count(*) FILTER (WHERE ${nc})::int`) : sql`NULL::int`} AS nc
      FROM ${sql.raw(table)} WHERE organization_id = ${organizationId} AND establishment_id = ${establishmentId} AND cancelled_at IS NULL AND ${between(at)}${extra ? sql.raw(` AND ${extra}`) : sql``}`);
    const row = r.rows[0] as { total: number; nc: number | null };
    return { total: Number(row.total), nonConform: row.nc === null ? null : Number(row.nc) };
  };
  const rubrics: [string, string, string, string | null, (string | null)?][] = [
    ["Relevés de température", "temperature_readings", "read_at", "conform = false"],
    ["Contrôles à réception", "reception_controls", "received_at", "conform = false"],
    ["Refroidissements rapides", "product_temperatures", "start_at", "conform = false", "kind = 'refroidissement'"],
    ["Températures produit", "product_temperatures", "start_at", "conform = false", "kind <> 'refroidissement'"],
    ["Huiles de friture", "oil_checks", "checked_at", "conform = false"],
    ["Plan de nettoyage", "cleaning_records", "done_at", null],
    ["Listes de contrôle", "checklist_runs", "done_at", "no_count > 0"],
    ["Traçabilité (étiquettes)", "trace_labels", "taken_at", null],
  ];
  const counts: HaccpShareCount[] = [];
  for (const [label, table, at, nc, extra] of rubrics)
    counts.push({ label, ...(await q(table, at, nc, extra ?? null)) });
  // Historique repris d'un autre logiciel : à part, et seulement s'il y en a sur la période.
  const imported = await q("haccp_imported_records", "occurred_at", "conform = false", null);
  if (imported.total) counts.push({ label: "Importés d'un autre logiciel", ...imported });
  // Les registres tenus à part, comme dans l'historique et le dossier PDF (C01-419) : une analyse non conforme manquait à la
  // synthèse. Seulement ceux qui ont servi : un restaurant sans laboratoire n'a pas à lire « Donnée manquante ».
  const follow: typeof rubrics = [
    ["Décongélations", "kitchen_labels", "produced_at", null, "kind = 'decongelation'"],
    ["Plats témoins", "kitchen_labels", "produced_at", null, "kind = 'temoin'"],
    ["Vérifications des thermomètres", "thermometer_checks", "checked_at", "conform = false"],
    ["Passages nuisibles", "pest_control_visits", "visit_on", "activity <> 'aucune'"],
    ["Analyses du laboratoire", "lab_visits", "visit_on", "result = 'non_conforme'"],
  ];
  const suivis: HaccpShareCount[] = [];
  for (const [label, table, at, nc, extra] of follow) {
    const n = await q(table, at, nc, extra ?? null);
    if (n.total) suivis.push({ label, ...n });
  }
  // Refroidissement rapide : « en combien de temps le produit a quitté la zone de danger ? » (mesures réelles, refroidissements terminés).
  const co =
    await dbx.execute(sql`SELECT count(*) FILTER (WHERE status = 'termine')::int AS done, count(*) FILTER (WHERE status = 'en_cours')::int AS unfinished,
      count(danger_minutes) FILTER (WHERE status = 'termine')::int AS measured, max(danger_minutes) FILTER (WHERE status = 'termine')::int AS max,
      percentile_disc(0.5) WITHIN GROUP (ORDER BY danger_minutes) FILTER (WHERE status = 'termine')::int AS median,
      count(*) FILTER (WHERE status = 'termine' AND conform = false)::int AS late
    FROM product_temperatures WHERE organization_id = ${organizationId} AND establishment_id = ${establishmentId} AND cancelled_at IS NULL
      AND kind = 'refroidissement' AND ${between("start_at")}`);
  const cr = co.rows[0] as {
    done: number;
    unfinished: number;
    measured: number;
    max: number | null;
    median: number | null;
    late: number;
  };
  const cooling: HaccpCoolingSummary = {
    done: Number(cr.done),
    measured: Number(cr.measured),
    unfinished: Number(cr.unfinished),
    maxMinutes: cr.max === null ? null : Number(cr.max),
    medianMinutes: cr.median === null ? null : Number(cr.median),
    late: Number(cr.late),
  };
  const ca =
    await dbx.execute(sql`SELECT count(*)::int AS total, count(*) FILTER (WHERE closed_at IS NULL)::int AS open FROM haccp_corrective_actions
    WHERE organization_id = ${organizationId} AND establishment_id = ${establishmentId} AND ${between("detected_at")}`);
  const c = ca.rows[0] as { total: number; open: number };
  return { counts, suivis, cooling, corrective: { total: Number(c.total), open: Number(c.open) } };
}
