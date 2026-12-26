/** Comptage d'inventaire : ligne à compter, saisie et brouillon gardé sur l'appareil (voir `count-form.tsx`). */
import { readStored, writeStored } from "@/lib/react/use-stored";
import type { StockState } from "../../actions";
import { readCountDraft, writeCountDraft, type CountEntries, type CountEntry as Entry } from "@/lib/stock/count-draft";
import { isNum, packTotal } from "@/lib/ui/quantity-input";

export type CountRow = {
  itemId: string;
  name: string;
  unit: string;
  category: string;
  categoryLabel: string;
  family: string | null;
  zone: string | null;
  packLabel: string | null;
  packSize: string | null;
  /** Quantité déjà enregistrée dans le brouillon (unités de stock), "" si non compté. */
  quantity: string;
  /** Stock théorique à la date du comptage (null = inconnu, aucun inventaire validé avant). */
  theoretical: string | null;
  /** Attendu selon les ventes × fiches (estimation) ; null si le produit n'est couvert par aucune fiche ou sans ventes. */
  expected?: string | null;
  lastPrice: string | null;
  /** Dernier prix HT par unité de stock (chiffrage estimé pendant le comptage), null si aucun prix. */
  unitPrice?: string | null;
  /** Code-barres normalisé du produit (scan). */
  barcode: string | null;
};

export const idle: StockState = { status: "idle", message: null };
/** Relecture du comptage des collègues (tour 100), et attente la plus longue d'une réponse. */
export const TEAM_MS = 20_000;
export const TEAM_WAIT_MS = 10_000;
export const storageKey = (id: string) => `altair.inventaire.${id}`;

/** Met à jour les saisies gardées sur l'appareil (stockage indisponible : ignoré, la sauvegarde est un confort). */
export function keepOnDevice(id: string, change: (kept: CountEntries) => CountEntries) {
  writeStored(storageKey(id), writeCountDraft(change(readCountDraft(readStored(storageKey(id))))));
}

/** « · » devant chaque information sauf la première (classe sur l'élément : une règle « span + span » ralentit toute l'appli). */
export const AFTER_DOT = "not-first:before:mx-1.5 not-first:before:content-['·']";

export const EMPTY_ENTRY: Entry = { packs: "", units: "" };
export const entryTotal = (e: Entry | undefined, packSize: string | null) =>
  e ? packTotal(e.packs, e.units, packSize) : null;
export const entryInvalid = (e: Entry | undefined) =>
  !!e && ((e.packs.trim() !== "" && !isNum(e.packs)) || (e.units.trim() !== "" && !isNum(e.units)));
