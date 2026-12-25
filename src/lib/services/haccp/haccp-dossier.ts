/**
 * Dossier HACCP (lot 5, étape 3) : tous les enregistrements d'un établissement sur une période, en un PDF à présenter
 * lors d'un contrôle sanitaire (DDPP). Les enregistrements annulés restent présents, marqués avec leur motif.
 */
import { shelfText } from "@/lib/haccp/kitchen-labels";
import { allFor } from "@/lib/db/concurrency";
import { serviceDayBetween } from "@/lib/db/service-day";
import { and, asc as ascOrder, between, eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { fmtDateTime, fmtLabelTime, isCalendarDay } from "@/lib/format/date-heure";
import { DossierTooLargeError, HaccpError } from "@/lib/haccp/errors";
import { lateEntryText } from "@/lib/haccp/offline-time";
import {
  cleaningFrequencyLabel,
  equipmentKindLabel,
  formatRange,
  formatTemperature,
  oilCheckKindLabel,
  productTempKindLabel,
  receptionGoodsLabel,
  receptionCategoryLabel,
  traceUsageLabel,
} from "@/lib/haccp/rules";
import { allergenLabel } from "@/lib/recipes/allergens";
import { allergenDishesUnchecked, type MatrixDish } from "@/lib/services/haccp/allergen-matrix";
import type { Period } from "@/lib/finance";
import { listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { serviceDay } from "@/lib/haccp/service-time";
import { correctiveSourceLabel } from "@/lib/haccp/automation";
import { decisionLabel } from "@/lib/services/haccp/haccp-livraisons";
import { receptionLinesFor, listReceptionControls } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listReadings, sensorReadingsByDay } from "@/lib/services/haccp/haccp-temperatures";
import { listChecklistRuns } from "@/lib/services/haccp/haccp-listes-controle";
import { listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import { listProductTemperatures, listTraces } from "@/lib/services/haccp/haccp-trace";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { listThermometerChecks } from "@/lib/services/haccp/haccp-thermometers";
import { thermoActionLabel } from "@/lib/haccp/thermometers";
import { coolingSummaryText, dangerExitText } from "@/lib/haccp/cooling-text";
import { sortCurve } from "@/lib/haccp/cooling";
import {
  importedMoment,
  importKindLabel,
  listHaccpImports,
  listImportedRecords,
} from "@/lib/services/haccp/haccp-import";
import { IMPORT_KINDS } from "@/lib/imports/haccp-history";
import { requireEstablishment } from "@/lib/services/core/scope";
import { labResultLabel } from "@/lib/services/haccp/lab-sampling";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { registerCompleteness } from "@/lib/services/haccp/haccp-completeness";
import { pluriel } from "@/lib/format/pluriel";
import { sansFichiers } from "@/lib/db/sans-fichiers";

const MAX_DAYS = 366;
/** Plafond par rubrique : au-delà, le dossier est refusé (jamais tronqué en silence) et la période doit être découpée. */
export const DOSSIER_MAX_ROWS = 20_000;
const t = (v: string | null | undefined) => (v ? formatTemperature(v) : "-");
const cancelled = (c: { cancelledAt: Date | string | null; cancelReason: string | null }) =>
  c.cancelledAt ? ` [ANNULÉ : ${c.cancelReason ?? ""}]` : "";
const ok = (b: boolean | null) => (b === null ? "-" : b ? "Conforme" : "NON CONFORME");
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

export function dossierPeriodError(p: Period): string | null {
  if (!isCalendarDay(p.from) || !isCalendarDay(p.to)) return "Période invalide.";
  const days = (Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86_400_000;
  if (!Number.isFinite(days) || days < 0) return "Période invalide.";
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
  // Allergènes de la carte (v0.383) : calculés depuis les fiches techniques, droit HACCP déjà vérifié ci-dessus.
  const allergens = await allergenDishesUnchecked(ctx.organizationId, dbx);
  // HACCP-19 : jamais tronqué en silence (lu avec une ligne de plus, refusé au-delà comme les autres rubriques).
  const corrective = await listCorrectiveActions(ctx, ids, { status: "toutes", period, limit: maxRows + 1 }, dbx);
  if (corrective.length > maxRows)
    throw new DossierTooLargeError(
      `Trop d'actions correctives sur la période pour un seul dossier (plus de ${maxRows.toLocaleString("fr-FR")}). Découpez la période en plusieurs dossiers.`,
    );
  // HACCP-06 : une seule requête pour les lignes de toutes les livraisons (et non 4 à 5 par livraison).
  const receptionDetails = await receptionLinesFor(receptions, dbx);
  const asc = <T>(rows: T[]) => [...rows].reverse();
  const nc = (rows: { conform: boolean | null; cancelledAt: unknown }[]) =>
    rows.filter((r) => r.conform === false && !r.cancelledAt).length;

  // HACCP-19 : « Nombre » compte les enregistrements valides ; les annulés sont dits à part.
  const isCancelled = (o: unknown): boolean => {
    if (!o || typeof o !== "object") return false;
    const r = o as Record<string, unknown>;
    if ("cancelledAt" in r) return !!r.cancelledAt;
    return Object.values(r).some(
      (v) => !!v && typeof v === "object" && !(v instanceof Date) && "cancelledAt" in v && !!v.cancelledAt,
    );
  };
  const rawCounts = [
    {
      label: "Relevés de température",
      n: readings.length + sensorDays.reduce((t, d) => t + Number(d.n), 0),
      nc: nc(readings.map((r) => r.reading)),
    },
    { label: "Contrôles à réception", n: receptions.length, nc: nc(receptions.map((r) => r.control)) },
    { label: "Refroidissements rapides", n: coolings.length, nc: nc(coolings.map((r) => r.row)) },
    { label: "Températures produit", n: productTemps.length, nc: nc(productTemps.map((r) => r.row)) },
    { label: "Huiles de friture", n: oils.length, nc: nc(oils.map((r) => r.check)) },
    { label: "Nettoyage", n: cleaning.length, nc: 0 },
    {
      label: "Listes de contrôle",
      n: checklists.length,
      nc: checklists.filter((c) => c.run.noCount > 0 && !c.run.cancelledAt).length,
    },
    { label: "Traçabilité (étiquettes)", n: traces.length, nc: 0 },
    { label: "Décongélations", n: thaws.length, nc: 0 },
    { label: "Plats témoins", n: witnesses.length, nc: 0 },
    { label: "Vérifications des thermomètres", n: thermoChecks.length, nc: nc(thermoChecks) },
    {
      label: "Passages nuisibles",
      n: pests.length,
      nc: pests.filter((p) => !p.v.cancelledAt && p.v.activity && p.v.activity !== "aucune").length,
    },
    {
      label: "Analyses du laboratoire",
      n: labs.length,
      nc: labs.filter((x) => !x.v.cancelledAt && x.v.result === "non_conforme").length,
    },
  ];
  const sizes = new Map<string, unknown[]>([
    ["Relevés de température", readings],
    ["Contrôles à réception", receptions],
    ["Refroidissements rapides", coolings],
    ["Températures produit", productTemps],
    ["Huiles de friture", oils],
    ["Nettoyage", cleaning],
    ["Listes de contrôle", checklists],
    ["Traçabilité (étiquettes)", traces],
    ["Décongélations", thaws],
    ["Vérifications des thermomètres", thermoChecks],
    ["Passages nuisibles", pests],
    ["Plats témoins", witnesses],
    ["Analyses du laboratoire", labs],
  ]);
  const counts = rawCounts.map((c) => {
    const cancelled = (sizes.get(c.label) ?? []).filter(isCancelled).length;
    return { ...c, n: c.n - cancelled, cancelled };
  });
  const none = (label: string): Block => ({
    kind: "para",
    text: `Aucun enregistrement sur la période (${label}) : donnée manquante.`,
  });

  const personnel = await personnelBoard(ctx, establishmentId, period.to, dbx);
  // HX-08 : attendus / faits / manquants par registre, et jours incomplets (jours fermés exclus).
  const comp = await registerCompleteness(ctx, establishmentId, period, now, dbx);
  const frDays = (ds: string[]) => ds.map(fr).join(", ");
  const blocks: Block[] = [
    { kind: "title", text: "Dossier HACCP" },
    { kind: "subtitle", text: `${est.name} · du ${fr(period.from)} au ${fr(period.to)}` },
    {
      kind: "para",
      text: `Plan de maîtrise sanitaire : enregistrements tenus dans ALTAIR (horodatage serveur, auteur enregistré, aucune modification ni suppression possible ; une erreur s'annule avec un motif et reste visible).${files.length ? " Les enregistrements importés d'un autre logiciel sont à part, en fin de dossier." : ""} Édité le ${fmtDateTime(now)}.`,
      size: 9,
    },
    ...(seal ? [{ kind: "seal" as const, qr: seal.qr, lines: seal.lines }] : []),
    { kind: "heading", text: "Synthèse" },
    {
      kind: "table",
      columns: [
        { label: "Enregistrements", width: 3 },
        { label: "Nombre", width: 1, align: "right" },
        { label: "Non conformes", width: 1, align: "right" },
      ],
      rows: counts.map((c) => [
        c.label,
        c.cancelled
          ? `${c.n.toLocaleString("fr-FR")} (+ ${c.cancelled} annulé${c.cancelled > 1 ? "s" : ""})`
          : c.n.toLocaleString("fr-FR"),
        ["Nettoyage", "Décongélations", "Plats témoins"].includes(c.label) || c.label.startsWith("Traçabilité")
          ? "-"
          : String(c.nc),
      ]),
      size: 9,
    },

    { kind: "heading", text: "Registres attendus et faits" },
    {
      kind: "table",
      columns: [
        { label: "Registre", width: 3 },
        { label: "Attendus", width: 1, align: "right" },
        { label: "Faits", width: 1, align: "right" },
        { label: "En retard", width: 1, align: "right" },
        { label: "Manquants", width: 1, align: "right" },
      ],
      rows: [
        [
          "Relevés de température (par équipement et par jour)",
          String(comp.temperatures.expected),
          String(comp.temperatures.done),
          String(comp.temperatures.late),
          String(comp.temperatures.missing),
        ],
        [
          "Nettoyage quotidien (par poste et par jour)",
          String(comp.cleaning.expected),
          String(comp.cleaning.done),
          "-",
          String(comp.cleaning.missing),
        ],
      ],
      size: 9,
    },
    {
      kind: "para",
      size: 9,
      text: `${pluriel(comp.openDays, "jour ouvert contrôlé")} (jour en cours exclu). ${
        comp.closedDays.length
          ? `${pluriel(comp.closedDays.length, "jour fermé exclu")} : ${frDays(comp.closedDays)}.`
          : "Aucun jour fermé."
      } « En retard » : relevé reçu plus de 15 minutes après l'heure indiquée.`,
    },
    {
      kind: "para",
      size: 9,
      bold: comp.incompleteDays.length > 0,
      text: comp.incompleteDays.length
        ? `${comp.incompleteDays.length} jour${comp.incompleteDays.length > 1 ? "s" : ""} incomplet${comp.incompleteDays.length > 1 ? "s" : ""} : ${frDays(comp.incompleteDays.map((d) => d.day))}.`
        : "Aucun jour incomplet.",
    },
    ...(comp.incompleteDays.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Jour", width: 1.4 },
              { label: "Manquant", width: 5 },
              { label: "Action corrective", width: 3 },
            ],
            rows: comp.incompleteDays.map((d) => [
              fr(d.day),
              d.details.join(", "),
              d.corrective ?? "AUCUNE ACTION CORRECTIVE ENREGISTRÉE",
            ]),
            size: 8,
          },
        ]
      : []),

    { kind: "heading", text: "Actions correctives (registre)" },
    ...(corrective.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Détecté le", width: 2 },
              { label: "Écart", width: 4 },
              { label: "Origine", width: 2 },
              { label: "Action menée", width: 3.4 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(corrective).map(({ action: a, closedByName, createdByName }) => [
              fmtDateTime(a.detectedAt),
              // C01-094 : un écart plus ancien, encore à traiter au début de la période, reste au dossier.
              serviceDay(a.detectedAt) < period.from ? `${a.title} (avant la période)` : a.title,
              `${correctiveSourceLabel(a.source)}${createdByName ? ` (${createdByName})` : " (automatique)"}`,
              a.closedAt ? `${a.actionTaken} (le ${fmtDateTime(a.closedAt)})` : "À TRAITER",
              closedByName ?? "-",
            ]),
          },
        ]
      : [none("actions correctives")]),

    { kind: "heading", text: "Équipements suivis" },
    ...(equipment.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Équipement", width: 3 },
              { label: "Type", width: 2 },
              { label: "Plage", width: 2 },
              { label: "Relevés / jour", width: 1, align: "right" as const },
              { label: "État", width: 1 },
            ],
            rows: equipment.map((e) => [
              e.name,
              equipmentKindLabel(e.kind),
              e.tempTracked ? formatRange(e.tempMin, e.tempMax) : "non suivi",
              e.tempTracked ? String(e.readingsPerDay) : "-",
              e.archivedAt ? "archivé" : "actif",
            ]),
          },
        ]
      : [none("équipements")]),

    { kind: "heading", text: "Relevés de température des équipements" },
    ...(readings.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Équipement", width: 2.4 },
              { label: "T°", width: 1, align: "right" as const },
              { label: "Plage", width: 1.6 },
              { label: "Résultat, action", width: 3.4 },
              { label: "Par", width: 1.6 },
            ],
            rows: asc(readings).map(({ reading: r, equipmentName, by }) => [
              fmtDateTime(r.readAt),
              equipmentName,
              t(r.temperature),
              formatRange(r.tempMin, r.tempMax),
              join(
                ok(r.conform),
                r.correctiveAction,
                r.comment,
                r.enteredOffline ? "saisi hors ligne" : null,
                lateEntryText(r.readAt, r.createdAt)?.toUpperCase(),
              ) + cancelled(r),
              by,
            ]),
          },
        ]
      : [none("températures")]),
    // HACCP-07 : sondes connectées, relevés conformes résumés (un relevé toutes les 15 minutes ne tiendrait pas dans le dossier).
    ...(sensorDays.length
      ? [
          { kind: "heading" as const, text: "Sondes connectées : relevés conformes, résumé par jour" },
          {
            kind: "table" as const,
            columns: [
              { label: "Jour", width: 1.6 },
              { label: "Équipement", width: 3 },
              { label: "Relevés", width: 1.2, align: "right" as const },
              { label: "Minimum", width: 1.4, align: "right" as const },
              { label: "Maximum", width: 1.4, align: "right" as const },
            ],
            rows: sensorDays.map((d) => [
              d.day.split("-").reverse().join("/"),
              d.equipmentName,
              String(d.n),
              t(d.min),
              t(d.max),
            ]),
          },
        ]
      : []),

    { kind: "heading", text: "Contrôles à réception" },
    ...(receptionDetails.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Fournisseur, camion", width: 2.4 },
              { label: "Produits contrôlés", width: 4.4 },
              { label: "Décision, action", width: 2.4 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(receptionDetails).map(({ control: c, lines, by }) => [
              fmtDateTime(c.receivedAt),
              join(
                c.supplierName,
                c.deliveryNote ? `BL ${c.deliveryNote}` : null,
                c.goods.length ? c.goods.map(receptionGoodsLabel).join(", ") : null,
                c.truckTemperature ? `camion ${t(c.truckTemperature)}` : null,
                c.vehicleClean === false ? "camion sale" : null,
              ),
              (lines.length ? "" : c.goods.length ? "sans température (produits secs)" : "") +
                lines
                  .map((l) =>
                    join(
                      l.label,
                      receptionCategoryLabel(l.category),
                      l.temperature ? t(l.temperature) : null,
                      l.dlc ? `DLC ${fr(l.dlc)}` : null,
                      l.lotNumber ? `lot ${l.lotNumber}` : null,
                      l.conform ? null : "NON CONFORME",
                    ),
                  )
                  .join("\n"),
              join(decisionLabel(c.decision), c.problem, c.correctiveAction, c.comment) + cancelled(c),
              by,
            ]),
          },
        ]
      : [none("réceptions")]),

    {
      kind: "heading",
      text: "Refroidissement rapide : courbe mesurée (de 63 °C à moins de 10 °C en 2 h au plus : obligatoire en restauration collective, repère du guide de bonnes pratiques en restauration commerciale)",
    },
    ...(coolings.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Début", width: 1.8 },
              { label: "Produit, méthode", width: 2.6 },
              { label: "Mesures (heure, T°, étape)", width: 3.2 },
              { label: "Zone de danger quittée", width: 2 },
              { label: "Résultat, action", width: 2.4 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(coolings).map(({ row: p, curve, by, endBy }) => [
              fmtDateTime(p.startAt),
              `${p.productLabel}\n${coolingSummaryText(p)}`,
              sortCurve(curve)
                .map(
                  (x) =>
                    `${fmtDateTime(x.at).slice(-5)} ${t(x.temp)}${x.kind === "debut" ? " départ" : x.kind === "fin" ? " fin" : ""}${x.note ? ` (${x.note})` : ""}${x.by ? ` · ${x.by}` : ""}`,
                )
                .join("\n"),
              dangerExitText(p),
              join(ok(p.conform), p.correctiveAction, p.comment) + cancelled(p),
              endBy && endBy !== by ? `${by}\nfin : ${endBy}` : by,
            ]),
          },
        ]
      : [none("refroidissements")]),

    { kind: "heading", text: "Températures produit (remise en température, contrôle à cœur)" },
    ...(productTemps.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Début", width: 2 },
              { label: "Produit, type", width: 3 },
              { label: "Départ", width: 1, align: "right" as const },
              { label: "Fin", width: 2.2 },
              { label: "Résultat, action", width: 3 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(productTemps).map(({ row: p, by }) => [
              fmtDateTime(p.startAt),
              `${p.productLabel}\n${productTempKindLabel(p.kind)}`,
              t(p.startTemp),
              p.endAt
                ? `${t(p.endTemp)} à ${fmtDateTime(p.endAt).slice(-5)} (${Math.round((new Date(p.endAt).getTime() - new Date(p.startAt).getTime()) / 60_000)} min)`
                : p.status === "en_cours"
                  ? "en cours"
                  : "-",
              join(ok(p.conform), p.correctiveAction, p.comment) + cancelled(p),
              by,
            ]),
          },
        ]
      : [none("températures produit")]),

    { kind: "heading", text: "Huiles de friture" },
    ...(oils.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Bac", width: 2 },
              { label: "Type", width: 1.8 },
              { label: "T°", width: 1, align: "right" as const },
              { label: "Polaires", width: 1, align: "right" as const },
              { label: "Résultat, action", width: 3 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(oils).map(({ check: c, fryer, by }) => [
              fmtDateTime(c.checkedAt),
              fryer,
              oilCheckKindLabel(c.kind).split(" (")[0]!,
              t(c.temperature),
              c.polarPct ? `${c.polarPct.replace(".", ",")} %` : "-",
              join(ok(c.conform), c.correctiveAction, c.comment) + cancelled(c),
              by,
            ]),
          },
        ]
      : [none("huiles")]),

    { kind: "heading", text: "Plan de nettoyage : postes réalisés" },
    ...(cleaning.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Zone", width: 2 },
              { label: "Poste", width: 3.4 },
              { label: "Fréquence", width: 1.4 },
              { label: "Commentaire", width: 2.2 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(cleaning).map(({ record: r, zone, task, frequency, by, hasPhoto }) => [
              fmtDateTime(r.doneAt),
              zone,
              task,
              cleaningFrequencyLabel(frequency),
              join(r.comment, hasPhoto ? "photo" : null) + cancelled(r),
              by,
            ]),
          },
        ]
      : [none("nettoyage")]),

    { kind: "heading", text: "Listes de contrôle" },
    ...(checklists.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Liste de contrôle", width: 2 },
              { label: "Oui / Non / N.É.", width: 1.6 },
              { label: "Points « Non »", width: 4.4 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(checklists).map(({ run: r, by }) => [
              fmtDateTime(r.doneAt),
              r.templateName,
              `${r.yesCount} / ${r.noCount} / ${r.naCount}`,
              (r.answers
                .filter((a) => a.answer === "non")
                .map((a) => join(a.label, a.comment))
                .join("\n") || "-") + cancelled(r),
              by,
            ]),
          },
        ]
      : [none("listes de contrôle")]),

    { kind: "heading", text: "Traçabilité des étiquettes" },
    ...(traces.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Produit", width: 3 },
              { label: "Lot, DLC", width: 2.2 },
              { label: "Utilisation", width: 2 },
              { label: "Allergènes", width: 2 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(traces).map((x) => [
              fmtLabelTime(x.takenAt),
              join(x.productLabel, x.brand, x.supplierName, x.weight) + cancelled(x),
              join(x.lotNumber ? `lot ${x.lotNumber}` : null, x.dlc ? `DLC ${fr(x.dlc)}` : null) || "-",
              join(traceUsageLabel(x.usage), x.productionName, x.hasPhoto ? "photo" : null),
              (x.allergens ?? []).map(allergenLabel).join(", ") || "-",
              x.by,
            ]),
          },
        ]
      : [none("traçabilité")]),
    { kind: "heading", text: "Décongélation (au froid, 0 à +4 °C ; jamais recongelé)" },
    ...(thaws.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Mis à décongeler", width: 2 },
              { label: "Produit, quantité", width: 3 },
              { label: "Lot", width: 1.8 },
              { label: "À consommer jusqu'au", width: 2 },
              { label: "Date d'origine", width: 1.8 },
              { label: "Par", width: 1.4 },
            ],
            rows: thaws.map(({ k, by }) => [
              fmtLabelTime(k.producedAt),
              join(k.productLabel, k.quantity, k.supplierLot ? `lot fournisseur ${k.supplierLot}` : null) +
                cancelled(k),
              k.lotNumber,
              `${fr(k.dlc)} (${shelfText(k)})`,
              k.originalDlc ? `${k.originalDateKind === "ddm" ? "DDM" : "DLC"} ${fr(k.originalDlc)}` : "-",
              by,
            ]),
          },
        ]
      : [none("décongélation")]),
    { kind: "heading", text: "Plats témoins" },
    ...(witnesses.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Prélevé", width: 2 },
              { label: "Plat, service", width: 3.4 },
              { label: "Lot", width: 1.8 },
              { label: "À garder jusqu'au", width: 2 },
              { label: "Par", width: 1.6 },
            ],
            rows: witnesses.map(({ k, by }) => [
              fmtLabelTime(k.producedAt),
              join(k.productLabel, k.service, k.quantity) + cancelled(k),
              k.lotNumber,
              fr(k.dlc),
              by,
            ]),
          },
        ]
      : [none("plats témoins")]),
    { kind: "heading", text: "Vérification des thermomètres dans l'eau glacée (référence 0 °C, tolérance ± 1 °C)" },
    ...(thermoChecks.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date et heure", width: 2 },
              { label: "Thermomètre", width: 2.6 },
              { label: "Lu", width: 1, align: "right" as const },
              { label: "Écart", width: 1, align: "right" as const },
              { label: "Résultat, action", width: 3.4 },
              { label: "Par", width: 1.4 },
            ],
            rows: asc(thermoChecks).map((c) => [
              fmtDateTime(c.checkedAt),
              c.thermometer,
              t(c.measured),
              t(c.deviation),
              join(ok(c.conform), thermoActionLabel(c.action), c.comment) + cancelled(c),
              c.by,
            ]),
          },
        ]
      : [none("thermomètres")]),
    ...allergenDossierBlocks(allergens.dishes, allergens.updatedAt, now),
    { kind: "heading", text: "Lutte contre les nuisibles : passages du prestataire" },
    ...(pests.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date", width: 1.4 },
              { label: "Prestataire, technicien", width: 2.6 },
              { label: "Activité, nuisibles", width: 2.4 },
              { label: "Constat, actions", width: 4 },
              { label: "Signature", width: 1.8 },
            ],
            rows: pests.map(({ v, provider, cert }) => [
              fr(v.visitOn) + (v.kind === "curatif" ? "\ncuratif" : ""),
              join(provider, cert ? `Certibiocide ${cert}` : null, v.technicianName) || "-",
              join(
                v.activity === null
                  ? "non renseignée"
                  : v.activity === "aucune"
                    ? "aucune activité"
                    : `activité ${v.activity}`,
                v.pests.join(", "),
              ),
              (join(v.findings, v.actions, v.recommendations, v.products) || "-") + cancelled(v),
              v.signedAt ? `signé par ${v.signerName} le ${fmtDateTime(v.signedAt)}` : "non signé",
            ]),
          },
        ]
      : [none("nuisibles")]),
    { kind: "heading", text: "Analyses du laboratoire" },
    ...(labs.length
      ? [
          {
            kind: "table" as const,
            columns: [
              { label: "Date", width: 1.4 },
              { label: "Laboratoire, préleveur", width: 2.6 },
              { label: "Prélèvements", width: 3.4 },
              { label: "Résultat", width: 3.4 },
            ],
            rows: labs.map(({ v, provider }) => [
              fr(v.visitOn),
              join(provider, v.technicianName) || "-",
              v.samples || "-",
              join(
                v.result === "non_conforme" ? "NON CONFORME" : labResultLabel(v.result),
                v.resultNote,
                v.resultCorrectionReason ? `corrigé : ${v.resultCorrectionReason}` : null,
              ) + cancelled(v),
            ]),
          },
        ]
      : [none("laboratoire")]),
    // H-15 (audit HACCP v0.429) : formation hygiène et règles d'hygiène signées de l'équipe, dans le dossier remis au contrôleur.
    ...personnelBlocks(personnel, now),
    ...importedBlocks(imported, files),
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
    completeness: comp,
    /** Lignes du résumé des sondes (jour × équipement), HACCP-07. */
    sensorSummaryRows: sensorDays.length,
    allergens: {
      dishes: allergens.dishes.length,
      toComplete: allergens.dishes.filter((d) => d.undeclared.length).length,
    },
  };
}

/** Historique importé : dit clairement que rien n'a été saisi dans ALTAIR, avec les fichiers d'origine et leur empreinte. */
function importedBlocks(
  rows: Awaited<ReturnType<typeof listImportedRecords>>,
  files: Awaited<ReturnType<typeof listHaccpImports>>,
): Block[] {
  if (!files.length) return [];
  const blocks: Block[] = [
    { kind: "heading", text: "Enregistrements importés d'un autre logiciel" },
    {
      kind: "para",
      size: 9,
      text: `Ces enregistrements n'ont pas été saisis dans ALTAIR. Ils sont repris de l'ancien logiciel de l'établissement, sans modification : ALTAIR ne garantit ni leur horodatage ni leur auteur, et ne les compte pas dans la synthèse. Les fichiers d'origine sont conservés.`,
    },
    {
      kind: "table",
      columns: [
        { label: "Fichier d'origine", width: 3 },
        { label: "Importé le", width: 1.8 },
        { label: "Par", width: 1.6 },
        { label: "Lignes", width: 1, align: "right" },
        { label: "Empreinte (SHA-256)", width: 3 },
      ],
      rows: files.map((f) => [
        `${f.fileName}\n${importKindLabel(f.kind)}`,
        fmtDateTime(f.createdAt),
        f.by,
        f.recordCount ? String(f.recordCount) : f.periodFrom ? "document" : "document, dates non lues",
        f.sha256.replace(/(.{22})(?=.)/g, "$1 "),
      ]),
      size: 8,
    },
  ];
  for (const k of IMPORT_KINDS) {
    const mine = rows.filter(({ r }) => r.kind === k.code).reverse();
    if (!mine.length) continue;
    blocks.push(
      { kind: "para", bold: true, text: `Importé : ${k.label.toLowerCase()} (${mine.length})` },
      {
        kind: "table",
        columns: [
          { label: "Date et heure", width: 2 },
          { label: "Élément", width: 3.4 },
          { label: "Valeur", width: 1.8 },
          { label: "Résultat, action", width: 2.6 },
          { label: "Par", width: 1.6 },
        ],
        rows: mine.map(({ r }) => [
          importedMoment(r),
          [r.item, r.detail].filter(Boolean).join("\n"),
          r.value || "-",
          join(r.conform === null ? null : ok(r.conform), r.correctiveAction, r.comment) || "-",
          r.doneBy ?? "non indiqué",
        ]),
      },
    );
  }
  return blocks;
}

/**
 * Rubrique « Allergènes de la carte » du dossier (v0.383) : l'information du consommateur exigée par le règlement
 * UE 1169/2011 (et le décret 2015-447), datée, avec les plats dont la fiche est incomplète signalés en premier.
 */
export function allergenDossierBlocks(dishes: readonly MatrixDish[], updatedAt: Date | null, now: Date): Block[] {
  const heading: Block = { kind: "heading", text: "Allergènes de la carte (14 allergènes, règlement UE 1169/2011)" };
  if (!dishes.length)
    return [
      heading,
      { kind: "para", text: "Aucun plat vendu enregistré dans les fiches techniques : donnée manquante." },
    ];
  const missing = dishes.filter((d) => d.undeclared.length);
  const intro =
    `État au ${fmtDateTime(now)}${updatedAt ? `, fiches techniques modifiées pour la dernière fois le ${fmtDateTime(updatedAt)}` : ""}. Calcul depuis les produits et sous-recettes de chaque fiche. ` +
    (missing.length
      ? `${pluriel(missing.length, "plat")} sur ${dishes.length} ${missing.length > 1 ? "ont" : "a"} des allergènes non renseignés ou non vérifiés : ils ne sont jamais annoncés sans allergène au client.`
      : `Les ${dishes.length} plats ont des allergènes renseignés et vérifiés.`);
  const ordered = [...missing, ...dishes.filter((d) => !d.undeclared.length)];
  return [
    heading,
    { kind: "para", text: intro, size: 9 },
    {
      kind: "table",
      columns: [
        { label: "Plat", width: 3 },
        { label: "Contient", width: 3.4 },
        { label: "Traces possibles", width: 2.4 },
        { label: "État de la fiche", width: 3 },
      ],
      rows: ordered.map((d) => [
        `${d.name}\n${d.courseLabel}`,
        d.contains.map(allergenLabel).join(", ") || (d.undeclared.length ? "-" : "aucun"),
        d.traces.map(allergenLabel).join(", ") || "-",
        d.undeclared.length ? `À COMPLÉTER : ${d.undeclared.join(", ")}` : "Complète",
      ]),
      size: 8,
    },
  ];
}

function fr(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/** Personnel (H-15) : formation hygiène la plus récente, attestation déposée, règles d'hygiène signées. */
function personnelBlocks(p: Awaited<ReturnType<typeof personnelBoard>>, now: Date): Block[] {
  const heading: Block = { kind: "heading", text: "Personnel : formation à l'hygiène et règles d'hygiène signées" };
  if (!p.rows.length)
    return [
      heading,
      { kind: "para", text: "Aucun salarié enregistré dans l'équipe de l'établissement : donnée manquante." },
    ];
  return [
    heading,
    // Un dossier de l'an dernier liste l'équipe d'aujourd'hui : c'est écrit, comme pour les allergènes (C01-183).
    { kind: "para", size: 9, text: `Équipe présente au ${fr(serviceDay(now))}, jour d'édition de ce dossier.` },
    {
      kind: "table",
      columns: [
        { label: "Salarié", width: 2.4 },
        { label: "Formation hygiène", width: 3.2 },
        { label: "Attestation", width: 1.4 },
        { label: "Règles d'hygiène", width: 2.6 },
      ],
      rows: p.rows.map((r) => [
        r.name,
        r.training
          ? join(
              r.training.title,
              r.training.doneOn ? `le ${fr(r.training.doneOn)}` : null,
              r.training.validUntil ? `à renouveler le ${fr(r.training.validUntil)}` : null,
            )
          : "Aucune enregistrée",
        r.training?.hasFile ? "Déposée" : "-",
        r.signedAt
          ? `Signées le ${fmtDateTime(r.signedAt)}${r.signedVersion && r.signedVersion !== p.version ? " (ancienne version)" : ""}`
          : "Non signées",
      ]),
    },
  ];
}
