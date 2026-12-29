/** Dossier HACCP : lecture de tous les registres de la période. Au-delà du plafond, le dossier est refusé, jamais tronqué. */
import { allFor } from "@/lib/db/concurrency";
import { serviceDayBetween } from "@/lib/db/service-day";
import { and, asc as ascOrder, between, eq, inArray, sql } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import { DossierTooLargeError, HaccpError } from "@/lib/haccp/errors";
import { haccpAllergens } from "@/lib/services/haccp/allergen-matrix";
import type { Period } from "@/lib/finance";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { receptionLinesFor, listReceptionControls } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listReadings, sensorReadingsByDay } from "@/lib/services/haccp/haccp-temperatures";
import { listChecklistRuns } from "@/lib/services/haccp/haccp-listes-controle";
import { listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import { sortiesNotees } from "@/lib/services/haccp/haccp-sorties";
import { listProductTemperatures } from "@/lib/services/haccp/haccp-trace-temperatures";
import { listTraces } from "@/lib/services/haccp/haccp-trace-lecture";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { listThermometerChecks } from "@/lib/services/haccp/haccp-thermometers";
import { listHaccpImports, listImportedRecords } from "@/lib/services/haccp/haccp-import";
import { dureesDesEcarts } from "@/lib/services/haccp/haccp-pannes-sonde";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { sansFichiers } from "@/lib/db/sans-fichiers";

export async function readDossier(
  ctx: AccessContext,
  establishmentId: string,
  period: Period,
  now: Date,
  dbx: DB,
  maxRows: number,
) {
  const [est] = await dbx
    .select({ name: schema.establishments.name, org: schema.organizations.name })
    .from(schema.establishments)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.establishments.organizationId))
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  if (!est) throw new HaccpError("Établissement introuvable.", { code: "introuvable" });
  const ids = [establishmentId];
  // Une ligne de plus que le plafond : permet de détecter une liste incomplète au lieu de la présenter comme le total.
  const limit = maxRows + 1;
  const [equipment, readings, receptions, cleaning, checklists, oils, traces, productTemps, coolings, sensorDays] =
    await allFor(dbx, [
      () => listEquipment(ctx, ids, { includeArchived: true }, dbx),
      () => listReadings(ctx, ids, period, { limit, sensorExceptionsOnly: true }, dbx),
      () => listReceptionControls(ctx, ids, period, dbx, limit),
      () => listCleaningRecords(ctx, ids, period, dbx, limit),
      () => listChecklistRuns(ctx, ids, period, dbx, limit),
      () => listOilChecks(ctx, ids, period, dbx, limit),
      () => listTraces(ctx, ids, period, { limit }, dbx),
      () => listProductTemperatures(ctx, ids, period, { limit, excludeKind: "refroidissement" }, dbx),
      () => listCoolings(ctx, ids, period, { limit }, dbx),
      () => sensorReadingsByDay(ctx, ids, period, dbx),
    ]);
  const tooMany = [
    ["relevés de température", readings],
    ["contrôles à réception", receptions],
    ["nettoyage", cleaning],
    ["listes de contrôle", checklists],
    ["huiles de friture", oils],
    ["traçabilité", traces],
    ["températures produit", productTemps],
    ["refroidissements", coolings],
  ]
    .filter(([, rows]) => (rows as unknown[]).length > maxRows)
    .map(([label]) => label as string);
  if (tooMany.length)
    throw new DossierTooLargeError(
      `Trop d'enregistrements sur la période pour un seul dossier (${tooMany.join(", ")} : plus de ${maxRows.toLocaleString("fr-FR")}). Découpez la période en plusieurs dossiers.`,
    );
  const PV = schema.pestControlVisits;
  const pests = await dbx
    .select({
      v: sansFichiers(PV),
      provider: schema.pestControlContracts.providerName,
      cert: schema.pestControlContracts.certibiocideNumber,
    })
    .from(PV)
    .leftJoin(schema.pestControlContracts, eq(schema.pestControlContracts.id, PV.contractId))
    .where(
      and(
        eq(PV.organizationId, ctx.organizationId),
        eq(PV.establishmentId, establishmentId),
        between(PV.visitOn, period.from, period.to),
      ),
    )
    .orderBy(ascOrder(PV.visitOn))
    .limit(limit);
  // Décongélation et plats témoins (étiquettes de cuisine), vérifications des thermomètres (v0.399). Préparations et
  // produits entamés sont déjà dans la traçabilité (leur étiquette y crée une ligne).
  const K = schema.kitchenLabels;
  const kitchen = await dbx
    .select({ k: K, by: sql<string>`COALESCE(${K.preparedBy}, ${schema.users.displayName})` })
    .from(K)
    .innerJoin(schema.users, eq(schema.users.id, K.printedBy))
    .where(
      and(
        eq(K.organizationId, ctx.organizationId),
        eq(K.establishmentId, establishmentId),
        inArray(K.kind, ["decongelation", "temoin"]),
        serviceDayBetween(K.producedAt, period.from, period.to),
      ),
    )
    .orderBy(ascOrder(K.producedAt))
    .limit(limit);
  const thaws = kitchen.filter(({ k }) => k.kind === "decongelation");
  // Produits entamés notés finis ou jetés (tour 168) : la preuve attendue pour une DLC dépassée.
  const sorties = await sortiesNotees(ctx, [...traces.map((t) => t.id), ...thaws.map(({ k }) => k.traceLabelId)], dbx);
  const witnesses = kitchen.filter(({ k }) => k.kind === "temoin");
  // C01-024 : analyses du laboratoire, avec leur résultat (un résultat attendu est dit, jamais présenté conforme).
  const LV = schema.labVisits;
  const labs = await dbx
    .select({ v: LV, provider: schema.labContracts.providerName })
    .from(LV)
    .leftJoin(schema.labContracts, eq(schema.labContracts.id, LV.contractId))
    .where(
      and(
        eq(LV.organizationId, ctx.organizationId),
        eq(LV.establishmentId, establishmentId),
        between(LV.visitOn, period.from, period.to),
      ),
    )
    .orderBy(ascOrder(LV.visitOn))
    .limit(limit);
  const thermoChecks = await listThermometerChecks(ctx, ids, period, { limit }, dbx);
  if (kitchen.length > maxRows || thermoChecks.length > maxRows)
    throw new DossierTooLargeError(
      `Trop d'enregistrements sur la période pour un seul dossier (décongélation, plats témoins ou thermomètres : plus de ${maxRows.toLocaleString("fr-FR")}). Découpez la période en plusieurs dossiers.`,
    );
  // Historique repris d'un autre logiciel : section à part, jamais mêlé aux enregistrements faits dans ALTAIR.
  const [imported, importFiles] = await allFor(dbx, [
    () => listImportedRecords(ctx, ids, period, { limit }, dbx),
    () => listHaccpImports(ctx, establishmentId, { period }, dbx),
  ]);
  if (imported.length > maxRows)
    throw new DossierTooLargeError(
      `Trop d'enregistrements importés sur la période pour un seul dossier (plus de ${maxRows.toLocaleString("fr-FR")}). Découpez la période en plusieurs dossiers.`,
    );
  const files = importFiles.filter((f) => !f.cancelledAt);
  // Allergènes de la carte (v0.383). C01-299 : la carte de cet établissement, comme à l'écran, et non celle de la société.
  const allergens = await haccpAllergens(ctx, establishmentId, dbx);
  // HACCP-19 : jamais tronqué en silence (lu avec une ligne de plus, refusé au-delà comme les autres rubriques).
  const corrective = await listCorrectiveActions(ctx, ids, { status: "toutes", period, limit: maxRows + 1 }, dbx);
  if (corrective.length > maxRows)
    throw new DossierTooLargeError(
      `Trop d'actions correctives sur la période pour un seul dossier (plus de ${maxRows.toLocaleString("fr-FR")}). Découpez la période en plusieurs dossiers.`,
    );
  const pannes = await dureesDesEcarts(
    ctx,
    corrective.map((c) => c.action),
    dbx,
  );
  // HACCP-06 : une seule requête pour les lignes de toutes les livraisons (et non 4 à 5 par livraison).
  const receptionDetails = await receptionLinesFor(receptions, dbx);
  const personnel = await personnelBoard(ctx, establishmentId, period.to, dbx);
  // HX-08 : attendus / faits / manquants par registre, et jours incomplets (jours fermés exclus).
  const comp = await registerCompleteness(ctx, establishmentId, period, now, dbx);
  return {
    est,
    equipment,
    readings,
    receptions,
    receptionDetails,
    cleaning,
    checklists,
    oils,
    traces,
    productTemps,
    coolings,
    sensorDays,
    pests,
    thaws,
    sorties,
    witnesses,
    labs,
    thermoChecks,
    imported,
    files,
    allergens,
    corrective,
    pannes,
    personnel,
    comp,
  };
}
export type DossierRows = Awaited<ReturnType<typeof readDossier>>;
