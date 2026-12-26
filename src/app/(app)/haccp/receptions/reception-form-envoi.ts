/** La saisie de départ d'une réception, et ce qui part au serveur. */

import { signedTemperature } from "@/components/haccp/temperature-input";
import {
  type Goods,
  type Temp,
  type Extra,
  type ReceptionInitial,
  type ChampTemperature,
  TEMP_FIELDS,
  EXTRA_CHIPS,
  toTemp,
  fmt,
} from "./reception-form-commun";

type Temperatures = Record<"frais" | "surgele" | "autres", Temp>;
type Depart = ReceptionInitial | null | undefined;

/** Correction d'un contrôle : le fournisseur déjà choisi. */
export function fournisseurDeDepart(initial: Depart): string {
  return initial ? (initial.supplierId ?? (initial.supplierName ? `nom:${initial.supplierName}` : "")) : "";
}

export function temperaturesDeDepart(initial: Depart): Temperatures {
  return {
    frais: toTemp(initial?.temps.frais),
    surgele: initial?.temps.surgele ? toTemp(initial.temps.surgele) : { neg: true, digits: "" },
    autres: toTemp(initial?.temps.autres),
  };
}

export function controlesDeDepart(initial: Depart): Extra[] {
  return (initial?.extras ?? []).map((e, i) => ({
    key: i,
    label: e.label,
    category: e.category,
    t: toTemp(e.temperature),
    dlc: e.dlc,
    lotNumber: e.lotNumber,
    packagingOk: e.packagingOk,
    labelOk: e.labelOk,
    itemId: e.itemId,
    quantity: e.quantity ?? null,
    note: e.note ?? null,
    avecDate: !!e.dlc,
    avecEtat: !e.packagingOk || !e.labelOk,
  }));
}

/** « Température surgelés : −12 °C (maximum −18 °C) » : proposé quand rien n'est écrit. */
export function problemeDeTemperature(hotFields: ChampTemperature[], hotExtras: Extra[], temps: Temperatures): string {
  return [
    ...hotFields.map(
      (f) =>
        `${f.label} : ${signedTemperature(temps[f.code].neg, temps[f.code].digits).replace("-", "−").replace(".", ",")} °C (maximum ${fmt(f.max!)})`,
    ),
    ...hotExtras.map(
      (e) =>
        `${e.label || EXTRA_CHIPS.find((c) => c.code === e.category)?.label || "Contrôle"} : ${signedTemperature(e.t.neg, e.t.digits).replace("-", "−").replace(".", ",")} °C`,
    ),
  ].join(" ; ");
}

/** Ce qui part au serveur. */
export function donneesReception(r: {
  establishmentId: string;
  supplier: string;
  newSupplier: string;
  deliveryNote: string;
  goods: Goods[];
  declared: boolean | null;
  nonConform: boolean;
  tooHot: boolean;
  autoProblem: string;
  problem: string;
  decision: string;
  correctiveAction: string;
  comment: string;
  temps: Temperatures;
  extras: Extra[];
  initial: ReceptionInitial | null | undefined;
  correctionReason: string;
}): string {
  return JSON.stringify({
    establishmentId: r.establishmentId,
    supplierId: r.supplier && r.supplier !== "__nouveau" && !r.supplier.startsWith("nom:") ? r.supplier : null,
    supplierName:
      r.supplier === "__nouveau" ? r.newSupplier : r.supplier.startsWith("nom:") ? r.supplier.slice(4) : null,
    deliveryNote: r.deliveryNote,
    vehicleClean: null,
    truckTemperature: "",
    goods: r.goods,
    declaredConform: r.declared,
    // Un problème écrit puis abandonné (« Conforme » touché ensuite) ne part pas avec une livraison conforme.
    problem: r.nonConform ? r.problem.trim() || (r.tooHot ? r.autoProblem : "") : "",
    // Aucune décision touchée : le service la demande. Une livraison trop chaude était « acceptée avec réserves » toute seule (C01-192).
    decision: r.nonConform ? r.decision || "accepte" : "accepte",
    correctiveAction: r.nonConform ? r.correctiveAction : "",
    comment: r.comment,
    temperatures: Object.fromEntries(
      TEMP_FIELDS.filter((f) => r.goods.includes(f.code)).map((f) => [
        f.code,
        signedTemperature(r.temps[f.code].neg, r.temps[f.code].digits),
      ]),
    ),
    lines: r.extras.map((e) => ({
      label: e.label,
      category: e.category,
      temperature: signedTemperature(e.t.neg, e.t.digits),
      dlc: e.dlc,
      lotNumber: e.lotNumber,
      packagingOk: e.packagingOk,
      labelOk: e.labelOk,
      itemId: e.itemId,
      quantity: e.quantity ?? null,
      note: e.note ?? null,
    })),
    replacesId: r.initial?.id ?? null,
    correctionReason: r.initial ? r.correctionReason : null,
  });
}
