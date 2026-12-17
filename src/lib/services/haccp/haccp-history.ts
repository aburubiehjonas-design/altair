/**
 * Historique HACCP par module (v0.159) : une seule vue pour chercher et exporter (Excel, CSV « ; ») les enregistrements
 * d'une période, quel que soit le module. Lecture seule, droits haccp.view ; s'appuie sur les listes existantes
 * (filtrage organisation et établissements déjà fait par chacune).
 */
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
import { listReadings } from "@/lib/services/haccp/haccp";
import { listChecklistRuns, listCleaningRecords, listOilChecks } from "@/lib/services/haccp/haccp-routines";
import { listProductTemperatures, listTraces } from "@/lib/services/haccp/haccp-trace";
import { listCoolings } from "@/lib/services/haccp/haccp-cooling";
import { coolingCurveText, coolingSummaryText } from "@/lib/haccp/cooling-text";

export const HISTORY_MODULES = [
  { code: "temperatures", label: "Relevés de température", search: "Un équipement" },
  { code: "tracabilite", label: "Traçabilité", search: "Un produit, un lot, une marque" },
  { code: "nettoyage", label: "Nettoyage", search: "Une zone, un poste" },
  { code: "checklists", label: "Listes de contrôle", search: "Nom de la liste de contrôle" },
  { code: "huiles", label: "Huiles de friture", search: "Une friteuse" },
  { code: "refroidissement", label: "Refroidissement rapide", search: "Un produit, une méthode" },
  { code: "produit", label: "Températures produit", search: "Un produit" },
] as const;
export type HistoryModule = (typeof HISTORY_MODULES)[number]["code"];
export const isHistoryModule = (v: string): v is HistoryModule => HISTORY_MODULES.some((m) => m.code === v);

export type HistoryRow = {
  id: string;
  at: Date;
  establishmentName: string;
  item: string;
  detail: string;
  value: string;
  conform: boolean | null;
  action: string | null;
  comment: string | null;
  by: string;
  cancelledAt: Date | null;
  cancelReason: string | null;
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** Recherche sans accents ni casse dans l'élément et le détail. */
export function matchesSearch(r: Pick<HistoryRow, "item" | "detail">, q: string | null | undefined): boolean {
  const n = q?.trim();
  if (!n) return true;
  return norm(`${r.item} ${r.detail}`).includes(norm(n));
}

export async function haccpHistory(
  ctx: AccessContext,
  establishmentIds: string[],
  module: HistoryModule,
  period: Period,
  q?: string | null,
  dbx: DB = defaultDb,
): Promise<HistoryRow[]> {
  let rows: HistoryRow[];
  switch (module) {
    case "temperatures":
      rows = (await listReadings(ctx, establishmentIds, period, { limit: 5000 }, dbx)).map(
        ({ reading: r, equipmentName, equipmentKind, establishmentName, by }) => ({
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
          cancelledAt: r.cancelledAt,
          cancelReason: r.cancelReason,
        }),
      );
      break;
    case "tracabilite": {
      // La liste des étiquettes cherche déjà dans le produit, le lot, la marque, le fournisseur et la préparation.
      const list = await listTraces(ctx, establishmentIds, period, { search: q, limit: 5000 }, dbx);
      return list.map((t) => ({
        id: t.id,
        at: t.takenAt,
        establishmentName: t.establishmentName,
        item: t.productionName ? `${t.productLabel} → ${t.productionName}` : t.productLabel,
        detail: [traceUsageLabel(t.usage), t.lotNumber ? `lot ${t.lotNumber}` : null, t.brand, t.supplierName]
          .filter(Boolean)
          .join(" · "),
        value: t.dlc ? `DLC ${t.dlc.split("-").reverse().join("/")}` : "",
        conform: null,
        action: null,
        comment: t.comment,
        by: t.by,
        cancelledAt: t.cancelledAt,
        cancelReason: t.cancelReason,
      }));
    }
    case "nettoyage":
      rows = (await listCleaningRecords(ctx, establishmentIds, period, dbx)).map(
        ({ record: r, task, frequency, zone, establishmentName, by }) => ({
          id: r.id,
          at: r.doneAt,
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
      rows = (await listChecklistRuns(ctx, establishmentIds, period, dbx)).map(({ run: r, establishmentName, by }) => ({
        id: r.id,
        at: r.doneAt,
        establishmentName,
        item: r.templateName,
        detail: `${r.yesCount} oui · ${r.noCount} non · ${r.naCount} sans objet`,
        value: r.noCount ? `${r.noCount} « Non »` : "Tout « Oui »",
        conform: r.noCount === 0,
        action: null,
        comment: r.comment,
        by,
        cancelledAt: r.cancelledAt,
        cancelReason: r.cancelReason,
      }));
      break;
    case "huiles":
      rows = (await listOilChecks(ctx, establishmentIds, period, dbx)).map(
        ({ check: c, fryer, establishmentName, by }) => ({
          id: c.id,
          at: c.checkedAt,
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
      rows = (await listCoolings(ctx, establishmentIds, period, { limit: 5000 }, dbx)).map(
        ({ row: p, curve, establishmentName, by }) => ({
          id: p.id,
          at: p.startAt,
          establishmentName,
          item: p.productLabel,
          detail: coolingSummaryText(p),
          value: coolingCurveText(curve, p),
          conform: p.conform,
          action: p.correctiveAction,
          comment: p.comment,
          by,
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
          { limit: 5000, excludeKind: "refroidissement" },
          dbx,
        )
      ).map(({ row: p, establishmentName, by }) => ({
        id: p.id,
        at: p.startAt,
        establishmentName,
        item: p.productLabel,
        detail: productTempKindLabel(p.kind),
        value: [
          formatTemperature(p.startTemp),
          p.endTemp !== null ? formatTemperature(p.endTemp) : p.status === "en_cours" ? "en cours" : null,
        ]
          .filter(Boolean)
          .join(" → "),
        conform: p.conform,
        action: p.correctiveAction,
        comment: p.comment,
        by,
        cancelledAt: p.cancelledAt,
        cancelReason: p.cancelReason,
      }));
      break;
  }
  return rows.filter((r) => matchesSearch(r, q));
}
