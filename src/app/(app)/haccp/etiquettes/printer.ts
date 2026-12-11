"use client";
import { useCallback, useEffect, useState } from "react";
import { LABEL_FORMATS, type LabelFormat } from "@/lib/haccp/kitchen-labels";
import type { RollKind } from "@/lib/haccp/brother";

/**
 * Réglages d'impression propres à l'appareil (v0.319), gardés dans le navigateur de la tablette ou du téléphone :
 * une tablette de cuisine reliée à une Brother en Wi-Fi n'a pas les mêmes réglages qu'un ordinateur de bureau.
 * - « systeme » : le PDF au format du rouleau s'ouvre, puis Imprimer (AirPrint sur iPad/iPhone, service d'impression
 *   Brother sur Android, pilote sur ordinateur). Marche partout, deux ou trois gestes de plus.
 * - « brother » : l'application gratuite Brother Smooth Print imprime directement (un geste), QL-820NWB / QL-1110NWB.
 */
export type PrintMode = "systeme" | "brother";
export interface PrinterSettings { mode: PrintMode; roll: RollKind; format: LabelFormat }

const KEY = "altair.etiquettes.imprimante";
const OLD_FORMAT_KEY = "altair.etiquettes.format";
export const DEFAULT_PRINTER: PrinterSettings = { mode: "systeme", roll: "prdecoupe", format: "62x100" };

export function readPrinter(): PrinterSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<PrinterSettings> | null;
    const legacy = localStorage.getItem(OLD_FORMAT_KEY);
    const format = [raw?.format, legacy].find((f): f is LabelFormat => !!f && LABEL_FORMATS.some((x) => x.code === f)) ?? DEFAULT_PRINTER.format;
    return { mode: raw?.mode === "brother" ? "brother" : "systeme", roll: raw?.roll === "continu" ? "continu" : "prdecoupe", format };
  } catch { return DEFAULT_PRINTER; }
}

export function usePrinter(): [PrinterSettings, (p: Partial<PrinterSettings>) => void] {
  const [p, setP] = useState<PrinterSettings>(DEFAULT_PRINTER);
  useEffect(() => { setP(readPrinter()); }, []);
  const update = useCallback((patch: Partial<PrinterSettings>) => {
    setP((cur) => {
      const next = { ...cur, ...patch };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* stockage indisponible : réglage pour cette visite seulement */ }
      return next;
    });
  }, []);
  return [p, update];
}

/** Préparateur choisi en dernier sur cet appareil (tablette partagée : la même personne enchaîne souvent). */
const PREP_KEY = "altair.etiquettes.preparateur";
export function readLastPreparer(): string {
  try { return localStorage.getItem(PREP_KEY) ?? ""; } catch { return ""; }
}
export function saveLastPreparer(name: string) {
  try { localStorage.setItem(PREP_KEY, name); } catch { /* sans effet */ }
}

/** Produits imprimés récemment sur cet appareil : affichés en premier. */
const RECENT_KEY = "altair.etiquettes.recents";
export function readRecents(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 12) : []; } catch { return []; }
}
export function pushRecent(key: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([key, ...readRecents().filter((k) => k !== key)].slice(0, 12))); } catch { /* sans effet */ }
}
