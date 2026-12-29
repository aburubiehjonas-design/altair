/**
 * Dossier HACCP (lot 5, étape 3) : tous les enregistrements d'un établissement sur une période, en un PDF à présenter
 * lors d'un contrôle sanitaire (DDPP). Les enregistrements annulés restent présents, marqués avec leur motif.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { fmtDateTime, isCalendarDay } from "@/lib/format/date-heure";
import { HaccpError } from "@/lib/haccp/errors";
import type { Period } from "@/lib/finance";
import { souffleur } from "@/lib/web/souffleur";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DOSSIER_MAX_ROWS, fr, parMorceaux } from "@/lib/services/haccp/haccp-dossier-commun";
import { readDossier } from "@/lib/services/haccp/haccp-dossier-lecture";
import { dossierCounts, countBlocks, completenessBlocks } from "@/lib/services/haccp/haccp-dossier-synthese";
import {
  correctiveBlocks,
  equipmentBlocks,
  temperatureBlocks,
  sensorBlocks,
  receptionBlocks,
  coolingBlocks,
  productTempBlocks,
  oilBlocks,
  cleaningBlocks,
  checklistBlocks,
  traceBlocks,
} from "@/lib/services/haccp/haccp-dossier-registres";
import {
  thawBlocks,
  witnessBlocks,
  thermometerBlocks,
  pestBlocks,
  labBlocks,
} from "@/lib/services/haccp/haccp-dossier-suivis";
import { importedBlocks, allergenDossierBlocks, personnelBlocks } from "@/lib/services/haccp/haccp-dossier-annexes";

const MAX_DAYS = 366;
export function dossierPeriodError(p: Period): string | null {
  if (!isCalendarDay(p.from) || !isCalendarDay(p.to)) return "Période invalide.";
  const days = (Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000;
  if (days < 0) return "Période invalide : la date de début est après la date de fin.";
  if (days >= MAX_DAYS) return "Période trop longue : un an au maximum par dossier.";
  return null;
}

/** Cachet facultatif (registre scellé, v0.172) : QR code et lignes imprimées en tête du dossier. */
export type DossierSeal = { qr: Uint8Array; lines: string[] };

export async function haccpDossier(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  now: Date = new Date(),
  dbx: DB = defaultDb,
  maxRows: number = DOSSIER_MAX_ROWS,
  seal: DossierSeal | null = null,
) {
  assertPermission(ctx, "haccp.view");
  const err = dossierPeriodError(period);
  if (err) throw new HaccpError(err);
  await requireEstablishment(ctx, establishmentId, dbx);
  const d = await readDossier(ctx, establishmentId, period, now, dbx, maxRows);
  const { est, files } = d;
  const counts = dossierCounts(d);
  const souffler = souffleur();
  const blocks: Block[] = [
    { kind: "title", text: "Dossier HACCP" },
    { kind: "subtitle", text: `${est.name} · du ${fr(period.from)} au ${fr(period.to)}` },
    {
      kind: "para",
      text: `Plan de maîtrise sanitaire : enregistrements tenus dans ALTAIR (horodatage serveur, auteur enregistré, aucune modification ni suppression possible ; une erreur s'annule avec un motif et reste visible).${files.length ? " Les enregistrements importés d'un autre logiciel sont à part, en fin de dossier." : ""} Édité le ${fmtDateTime(now)}.`,
      size: 9,
    },
    ...(seal ? [{ kind: "seal" as const, qr: seal.qr, lines: seal.lines }] : []),
    ...countBlocks(counts),
    ...completenessBlocks(d),
    ...correctiveBlocks(d, period),
    ...equipmentBlocks(d),
    ...(await parMorceaux(d, "readings", temperatureBlocks, souffler)),
    ...sensorBlocks(d),
    ...(await parMorceaux(d, "receptionDetails", receptionBlocks, souffler)),
    ...(await parMorceaux(d, "coolings", coolingBlocks, souffler)),
    ...(await parMorceaux(d, "productTemps", productTempBlocks, souffler)),
    ...(await parMorceaux(d, "oils", oilBlocks, souffler)),
    ...(await parMorceaux(d, "cleaning", cleaningBlocks, souffler)),
    ...(await parMorceaux(d, "checklists", checklistBlocks, souffler)),
    ...(await parMorceaux(d, "traces", traceBlocks, souffler)),
    ...thawBlocks(d),
    ...witnessBlocks(d),
    ...thermometerBlocks(d),
    ...allergenDossierBlocks(d.allergens.dishes, d.allergens.updatedAt, now),
    ...pestBlocks(d),
    ...labBlocks(d),
    // H-15 (audit HACCP v0.429) : formation hygiène et règles d'hygiène signées de l'équipe, dans le dossier remis au contrôleur.
    ...personnelBlocks(d.personnel, now),
    ...importedBlocks(d.imported, d.files),
    { kind: "space", size: 10 },
    {
      kind: "para",
      text: "Les photos (étiquettes, nettoyage, listes de contrôle) et les attestations de formation sont consultables dans ALTAIR et par le lien contrôleur.",
      size: 8,
    },
  ];
  const bytes = await renderPdf(blocks, {
    title: `Dossier HACCP · ${est.name}`,
    author: est.org,
    subject: `Du ${fr(period.from)} au ${fr(period.to)}`,
    footer: `${est.name} · Dossier HACCP du ${fr(period.from)} au ${fr(period.to)}`,
  });
  return {
    bytes,
    establishmentName: est.name,
    counts,
    /** HX-08 : attendus / faits / manquants et jours incomplets (aussi imprimés dans le PDF). */
    completeness: d.comp,
    /** Lignes du résumé des sondes (jour × équipement), HACCP-07. */
    sensorSummaryRows: d.sensorDays.length,
    allergens: {
      dishes: d.allergens.dishes.length,
      toComplete: d.allergens.dishes.filter((d) => d.undeclared.length).length,
    },
  };
}
