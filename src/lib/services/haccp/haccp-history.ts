/**
 * Historique HACCP par module (v0.159) : une seule vue pour chercher et exporter (Excel, CSV « ; ») les enregistrements
 * d'une période, quel que soit le module. Lecture seule, droits haccp.view ; s'appuie sur les listes existantes
 * (filtrage organisation et établissements déjà fait par chacune).
 */
import { bonLivraison } from "@/lib/haccp/bon-livraison";
import { minutesEntamees } from "@/lib/haccp/service-time";
import { lotPattern, normalizeLot } from "@/lib/haccp/lot-number";
import type { Period } from "@/lib/finance";
import { type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import {
  cleaningFrequencyLabel,
  equipmentKindLabel,
  formatTemperature,
  oilCheckKindLabel,
  productTempKindLabel,
  traceUsageLabel,
} from "@/lib/haccp/rules";
import { decisionLabel, receptionDetailText, receptionProblemText } from "@/lib/services/haccp/haccp-livraisons";
import { listEquipment } from "@/lib/services/haccp/haccp-materiel";
import { listReadings, readingCounts } from "@/lib/services/haccp/haccp-temperatures";
import { listReceptionControls, receptionLinesFor } from "@/lib/services/haccp/haccp-livraisons-lecture";
import { pageDemandee } from "@/lib/format/pagination";
import { pluriel } from "@/lib/format/pluriel";
import { jourSeul } from "@/lib/format/date-heure";
import { EXPORT_MAX_ROWS } from "@/lib/web/csv";
import { trouve, trouveMots } from "@/lib/format/sans-accent";
import { listImportedRecords } from "@/lib/services/haccp/haccp-import";
import { listChecklistRuns } from "@/lib/services/haccp/haccp-listes-controle";
import { listCleaningRecords } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { listOilChecks } from "@/lib/services/haccp/haccp-huiles";
import { sortiesNotees, texteSortie } from "@/lib/services/haccp/haccp-sorties";
import { listProductTemperatures } from "@/lib/services/haccp/haccp-trace-temperatures";
import { listTraces } from "@/lib/services/haccp/haccp-trace-lecture";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { HISTORY_SUIVIS, isHistorySuivi, suiviHistory } from "@/lib/services/haccp/haccp-history-suivis";
import { entryNote } from "@/lib/haccp/offline-time";
import { coolingCurveText, coolingSummaryText } from "@/lib/haccp/cooling-text";

export const HISTORY_MODULES = [
  { code: "temperatures", label: "Relevés de température", search: "Un équipement" },
  { code: "tracabilite", label: "Traçabilité", search: "Un produit, un lot, une marque" },
  { code: "receptions", label: "Réceptions", search: "Un fournisseur, un produit, un lot" },
  { code: "nettoyage", label: "Nettoyage", search: "Une zone, un poste" },
  { code: "checklists", label: "Listes de contrôle", search: "Nom de la liste de contrôle" },
  { code: "huiles", label: "Huiles de friture", search: "Une friteuse" },
  { code: "refroidissement", label: "Refroidissement rapide", search: "Un produit, une méthode" },
  { code: "produit", label: "Températures produit", search: "Un produit" },
  ...HISTORY_SUIVIS,
] as const;
export type HistoryModule = (typeof HISTORY_MODULES)[number]["code"];
/** Registres qui disent « Conforme » ou « Non conforme » : eux seuls se filtrent sur les non conformes (appli HACCP, tour 215). */
const AVEC_CONFORMITE = new Set<HistoryModule>([
  "temperatures",
  "receptions",
  "checklists",
  "huiles",
  "refroidissement",
  "produit",
  "thermometres",
  "laboratoire",
]);
export const filtreNonConformes = (m: HistoryModule): boolean => AVEC_CONFORMITE.has(m);
export const isHistoryModule = (v: string): v is HistoryModule => HISTORY_MODULES.some((m) => m.code === v);

export type HistoryRow = {
  id: string;
  at: Date;
  establishmentName: string;
  item: string;
  detail: string;
  value: string;
  conform: boolean | null;
  /** Ce qui n'allait pas, quand le registre le note à part de l'action (réceptions, C01-327). */
  problem?: string | null;
  action: string | null;
  comment: string | null;
  by: string;
  cancelledAt: Date | null;
  cancelReason: string | null;
  /** Ligne reprise d'un autre logiciel (jamais saisie dans ALTAIR) et faux si le fichier ne donne pas l'heure. */
  imported?: boolean;
  hasTime?: boolean;
  /** Détail affiché et exporté, températures comprises (C01-365) ; la recherche lit `detail`, sinon « 12 » trouverait 12 °C. */
  shownDetail?: string;
  /** Saisi hors ligne ou reçu en retard (C01-364) : le dossier du contrôleur le disait, le journal non. */
  late?: string | null;
};

/** La même recherche est faite sur chaque ligne : son motif n'est préparé qu'une fois (C13-216). */
let dernier: { q: string; lot: RegExp | null } = { q: "", lot: null };
function lotCherche(q: string): RegExp | null {
  if (dernier.q !== q) {
    const pattern = lotPattern(q);
    dernier = { q, lot: pattern ? new RegExp(pattern) : null };
  }
  return dernier.lot;
}

/** Recherche sans accents ni casse dans l'élément et le détail, mots dans n'importe quel ordre ; un n° de lot, quelle que soit sa ponctuation (C01-219). */
export function matchesSearch(r: Pick<HistoryRow, "item" | "detail">, q: string | null | undefined): boolean {
  const texte = `${r.item} ${r.detail}`;
  if (trouve(texte, q ?? "")) return true;
  // Un chiffre tapé est un n° de lot : mot à mot, « Lot A4512 » trouvait aussi le lot XA4512.
  if (!/\d/.test(q ?? "") && trouveMots(texte, q ?? "")) return true;
  const lot = lotCherche(q ?? "");
  if (!lot) return false;
  // Chaque lot est écrit « lot L-4512 », suivi d'une parenthèse ou d'un point médian ; sans produit, il sert de nom à la ligne.
  return [...`${r.item} · ${r.detail}`.matchAll(/\blot ([^()·]+)/gi)].some((m) => lot.test(normalizeLot(m[1]) ?? ""));
}

/** Lignes ALTAIR affichées au plus à l'écran ; l'export en demande davantage (EXPORT_MAX_ROWS). */
const SCREEN_MAX = 5000;
/** Lignes importées affichées au plus par période : un an de relevés d'un restaurant tient largement dessous. */
const MAX_IMPORTED = 20_000;

/** Journal d'un registre : saisies ALTAIR et lignes importées d'un autre logiciel, marquées comme telles. */
export async function haccpHistory(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  q?: string | null,
  dbx: DB = defaultDb,
  max = SCREEN_MAX,
): Promise<HistoryRow[]> {
  return (await haccpHistoryExport(ctx, establishmentIds, module, period, q, dbx, max)).rows;
}

/** Le même journal, et s'il est coupé : la recherche trie après la limite, le nombre de lignes rendues ne le dit pas (C01-389). */
export async function haccpHistoryExport(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  q: string | null | undefined,
  dbx: DB = defaultDb,
  max = EXPORT_MAX_ROWS,
  nc = false,
): Promise<{ rows: HistoryRow[]; cut: boolean }> {
  const read = await ownHistory(ctx, establishmentIds, module, period, q, dbx, max, 0, nc);
  const imported = await importedHistory(ctx, establishmentIds, module, period, q, dbx, max);
  return { rows: merged(keep(module, read, q, nc), mauvais(imported, nc)), cut: read.length >= max };
}

/** Recherche dans les lignes lues ; températures et traçabilité cherchent déjà en base, avant la limite. */
const keep = (module: HistoryModule, rows: HistoryRow[], q: string | null | undefined, nc = false) =>
  mauvais(module === "tracabilite" || module === "temperatures" ? rows : rows.filter((r) => matchesSearch(r, q)), nc);
/** Les non conformes seulement, annulées comprises : elles restent visibles avec leur motif, comme dans les relevés. */
const mauvais = (rows: HistoryRow[], nc: boolean) => (nc ? rows.filter((r) => r.conform === false) : rows);
const merged = (own: HistoryRow[], imported: HistoryRow[]) =>
  imported.length ? [...own, ...imported].sort((a, b) => b.at.getTime() - a.at.getTime()) : own;

export type HistoryPage = {
  shown: HistoryRow[];
  page: number;
  pages: number;
  /** Enregistrements valables, non conformes, importés et annulés de toute la période (pas seulement de la page). */
  active: number;
  nonConform: number;
  /** Températures : écarts distincts, une panne suivie par une sonde comptant pour un ; null quand c'est le même nombre. */
  ecarts: number | null;
  imported: number;
  cancelled: number;
  /** Plus de lignes que l'écran n'en lit : seules les plus récentes sont comptées, la page le dit. */
  cut: number | null;
};

/** Une page de l'Historique. Les températures sont comptées et paginées en base (C01-068), une sonde en écrit des milliers. */
export async function haccpHistoryPage(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  o: { q?: string | null; page?: string; size: number; nc?: boolean },
  dbx: DB = defaultDb,
): Promise<HistoryPage> {
  const nc = o.nc ?? false;
  const imported = mauvais(await importedHistory(ctx, establishmentIds, module, period, o.q, dbx, SCREEN_MAX), nc);
  if (module === "temperatures") {
    const equipmentIds = await searchedEquipment(ctx, establishmentIds, o.q, dbx);
    const n = await readingCounts(ctx, establishmentIds, period, { equipmentIds, nonConformOnly: nc }, dbx);
    const p = pageDemandee(o.page, n.total + imported.length, o.size);
    // Sans import, la base saute droit à la page. Avec, il faut les lignes du début pour intercaler les deux journaux.
    const own = imported.length
      ? await ownHistory(ctx, establishmentIds, module, period, o.q, dbx, p.debut + o.size, 0, nc)
      : await ownHistory(ctx, establishmentIds, module, period, o.q, dbx, o.size, p.debut, nc);
    const all = merged(own, imported);
    return {
      shown: imported.length ? all.slice(p.debut, p.debut + o.size) : all,
      page: p.page,
      pages: p.pages,
      active: n.total - n.cancelled + imported.length,
      nonConform: n.nonConform + imported.filter((r) => r.conform === false).length,
      ecarts: n.ecarts < n.nonConform ? n.ecarts + imported.filter((r) => r.conform === false).length : null,
      imported: imported.length,
      cancelled: n.cancelled,
      cut: null,
    };
  }
  const read = await ownHistory(ctx, establishmentIds, module, period, o.q, dbx, SCREEN_MAX);
  const rows = merged(keep(module, read, o.q, nc), imported);
  const active = rows.filter((r) => !r.cancelledAt);
  const p = pageDemandee(o.page, rows.length, o.size);
  return {
    shown: rows.slice(p.debut, p.debut + o.size),
    page: p.page,
    pages: p.pages,
    active: active.length,
    nonConform: active.filter((r) => r.conform === false).length,
    ecarts: null,
    imported: imported.length,
    cancelled: rows.length - active.length,
    cut: read.length >= SCREEN_MAX ? SCREEN_MAX : null,
  };
}

/** Équipements dont le nom ou le type répond à la recherche ; undefined sans recherche. */
async function searchedEquipment(
  ctx: AccessContext,
  establishmentIds: string[],
  q: string | null | undefined,
  dbx: DB,
): Promise<string[] | undefined> {
  if (!q?.trim()) return undefined;
  const all = await listEquipment(ctx, establishmentIds, { includeArchived: true }, dbx);
  return all.filter((e) => matchesSearch({ item: e.name, detail: equipmentKindLabel(e.kind) }, q)).map((e) => e.id);
}

async function importedHistory(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  q: string | null | undefined,
  dbx: DB,
  max: number,
): Promise<HistoryRow[]> {
  if (module === "refroidissement" || isHistorySuivi(module)) return [];
  const rows = (
    await listImportedRecords(ctx, establishmentIds, period, { kind: module, limit: Math.max(MAX_IMPORTED, max) }, dbx)
  ).map(({ r, establishmentName }): HistoryRow => ({
    id: r.id,
    at: r.occurredAt,
    establishmentName,
    item: r.item,
    detail: r.detail,
    value: r.value,
    conform: r.conform,
    action: r.correctiveAction,
    comment: r.comment,
    by: r.doneBy ?? "Auteur non indiqué",
    cancelledAt: null,
    cancelReason: null,
    imported: true,
    hasTime: r.hasTime,
  }));
  return rows.filter((r) => matchesSearch(r, q));
}

/** Qui a commencé et, si c'est un collègue, qui a pris la mesure de fin. */
const startedAndEnded = (by: string, endBy: string | null) => (endBy && endBy !== by ? `${by}, fin : ${endBy}` : by);

async function ownHistory(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  q?: string | null,
  dbx: DB = defaultDb,
  max = SCREEN_MAX,
  offset = 0,
  /** Relevés seulement : filtrés en base, avant la page. Les autres registres le sont ensuite (`keep`). */
  nc = false,
): Promise<HistoryRow[]> {
  if (isHistorySuivi(module)) return suiviHistory(ctx, establishmentIds, module, period, dbx, max);
  let rows: HistoryRow[];
  switch (module) {
    case "temperatures":
      rows = (
        await listReadings(
          ctx,
          establishmentIds,
          period,
          {
            limit: max,
            offset,
            nonConformOnly: nc,
            equipmentIds: await searchedEquipment(ctx, establishmentIds, q, dbx),
          },
          dbx,
        )
      ).map(({ reading: r, equipmentName, equipmentKind, establishmentName, by }) => ({
        id: r.id,
        at: r.readAt,
        establishmentName,
        item: equipmentName,
        detail: equipmentKindLabel(equipmentKind),
        value: formatTemperature(r.temperature),
        conform: r.conform,
        action: r.correctiveAction,
        comment: r.comment,
        by: by ?? "Donnée manquante",
        late: entryNote(r.readAt, r.createdAt, r.enteredOffline),
        cancelledAt: r.cancelledAt,
        cancelReason: r.cancelReason,
      }));
      break;
    case "tracabilite": {
      // La liste des étiquettes cherche déjà dans le produit, le lot, la marque, le fournisseur et la préparation.
      const list = await listTraces(ctx, establishmentIds, period, { search: q, limit: max }, dbx);
      const sorties = await sortiesNotees(
        ctx,
        list.map((t) => t.id),
        dbx,
      );
      return list.map((t) => {
        const detail = [traceUsageLabel(t.usage), t.lotNumber ? `lot ${t.lotNumber}` : null, t.brand, t.supplierName]
          .filter(Boolean)
          .join(" · ");
        const sortie = t.cancelledAt ? null : texteSortie(sorties.get(t.id));
        return {
          id: t.id,
          at: t.takenAt,
          hasTime: !jourSeul(t.takenAt),
          establishmentName: t.establishmentName,
          item: t.productionName ? `${t.productLabel} → ${t.productionName}` : t.productLabel,
          detail,
          ...(sortie ? { shownDetail: `${detail} · ${sortie}` } : {}),
          value: t.dlc ? `DLC ${t.dlc.split("-").reverse().join("/")}` : "",
          conform: null,
          action: null,
          comment: t.comment,
          by: t.by,
          cancelledAt: t.cancelledAt,
          cancelReason: t.cancelReason,
        };
      });
    }
    case "receptions":
      rows = (await receptionLinesFor(await listReceptionControls(ctx, establishmentIds, period, dbx, max), dbx)).map(
        ({ control: c, lines, establishmentName, by }) => ({
          id: c.id,
          at: c.receivedAt,
          establishmentName,
          item: c.supplierName,
          detail: [
            c.deliveryNote ? bonLivraison(c.deliveryNote) : null,
            ...lines.map((l) => (l.lotNumber ? `${l.label} (lot ${l.lotNumber})` : l.label)),
          ]
            .filter(Boolean)
            .join(" · "),
          value: decisionLabel(c.decision),
          conform: c.conform,
          shownDetail: receptionDetailText(c, lines),
          problem: receptionProblemText(c, lines),
          action: c.correctiveAction,
          comment: c.comment,
          by,
          cancelledAt: c.cancelledAt,
          cancelReason: c.cancelReason,
        }),
      );
      break;
    case "nettoyage":
      rows = (await listCleaningRecords(ctx, establishmentIds, period, dbx, max)).map(
        ({ record: r, task, frequency, zone, establishmentName, by }) => ({
          id: r.id,
          at: r.doneAt,
          late: entryNote(r.doneAt, r.createdAt),
          establishmentName,
          item: `${zone} › ${task}`,
          detail: cleaningFrequencyLabel(frequency),
          value: "Fait",
          conform: null,
          action: null,
          comment: r.comment,
          by,
          cancelledAt: r.cancelledAt,
          cancelReason: r.cancelReason,
        }),
      );
      break;
    case "checklists":
      rows = (await listChecklistRuns(ctx, establishmentIds, period, dbx, max)).map(
        ({ run: r, establishmentName, by }) => ({
          id: r.id,
          at: r.doneAt,
          late: entryNote(r.doneAt, r.createdAt),
          establishmentName,
          item: r.templateName,
          detail: [
            `${r.yesCount} oui`,
            `${r.noCount} non`,
            r.naCount ? pluriel(r.naCount, "non évalué", "non évalués") : null,
          ]
            .filter(Boolean)
            .join(" · "),
          // C01-213 : « Tout Oui » seulement si c'est vrai, et ce qui a été fait pour chaque « Non » est dans l'export.
          value: r.noCount
            ? `${r.noCount} « Non »`
            : r.yesCount === 0
              ? "Non évalué"
              : r.naCount
                ? "Aucun « Non »"
                : "Tout « Oui »",
          // C01-330 : une liste où rien n'a été évalué n'est pas « Conforme ».
          conform: r.noCount ? false : r.yesCount ? true : null,
          action:
            r.answers
              .filter((a) => a.answer === "non")
              .map((a) => (a.comment ? `${a.label} : ${a.comment}` : a.label))
              .join(" ; ") || null,
          comment: r.comment,
          by,
          cancelledAt: r.cancelledAt,
          cancelReason: r.cancelReason,
        }),
      );
      break;
    case "huiles":
      rows = (await listOilChecks(ctx, establishmentIds, period, dbx, max)).map(
        ({ check: c, fryer, establishmentName, by }) => ({
          id: c.id,
          at: c.checkedAt,
          late: entryNote(c.checkedAt, c.createdAt),
          establishmentName,
          item: fryer,
          detail: oilCheckKindLabel(c.kind),
          value: [
            c.temperature ? formatTemperature(c.temperature) : null,
            c.polarPct ? `${c.polarPct.replace(".", ",")} % composés polaires` : null,
          ]
            .filter(Boolean)
            .join(" · "),
          conform: c.conform,
          action: c.correctiveAction,
          comment: c.comment,
          by,
          cancelledAt: c.cancelledAt,
          cancelReason: c.cancelReason,
        }),
      );
      break;
    case "refroidissement":
      rows = (await listCoolings(ctx, establishmentIds, period, { limit: max }, dbx)).map(
        ({ row: p, curve, establishmentName, by, endBy }) => ({
          id: p.id,
          at: p.startAt,
          establishmentName,
          item: p.productLabel,
          detail: coolingSummaryText(p),
          value: coolingCurveText(curve, p),
          conform: p.conform,
          action: p.correctiveAction,
          comment: p.comment,
          by: startedAndEnded(by, endBy),
          cancelledAt: p.cancelledAt,
          cancelReason: p.cancelReason,
        }),
      );
      break;
    case "produit":
      rows = (
        await listProductTemperatures(
          ctx,
          establishmentIds,
          period,
          { limit: max, excludeKind: "refroidissement" },
          dbx,
        )
      ).map(({ row: p, establishmentName, by, endBy }) => ({
        id: p.id,
        at: p.startAt,
        establishmentName,
        item: p.productLabel,
        detail: productTempKindLabel(p.kind),
        value: [
          formatTemperature(p.startTemp),
          p.endTemp !== null
            ? `${formatTemperature(p.endTemp)}${p.endAt ? ` en ${minutesEntamees(p.startAt, p.endAt)} min` : ""}`
            : p.status === "en_cours" && !p.cancelledAt
              ? "en cours"
              : null,
        ]
          .filter(Boolean)
          .join(" → "),
        conform: p.conform,
        action: p.correctiveAction,
        comment: p.comment,
        by: startedAndEnded(by, endBy),
        cancelledAt: p.cancelledAt,
        cancelReason: p.cancelReason,
      }));
      break;
  }
  return rows;
}
