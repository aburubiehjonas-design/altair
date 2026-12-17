"use client";
import { useCallback, useMemo } from "react";
import { parseStringList, readStored, useStored, writeStored } from "@/lib/react/use-stored";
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
export interface PrinterSettings {
  mode: PrintMode;
  roll: RollKind;
  format: LabelFormat;
}

const KEY = "altair.etiquettes.imprimante";
const OLD_FORMAT_KEY = "altair.etiquettes.format";
export const DEFAULT_PRINTER: PrinterSettings = { mode: "systeme", roll: "prdecoupe", format: "62x100" };

export function readPrinter(): PrinterSettings {
  return parsePrinter(readStored(KEY), readStored(OLD_FORMAT_KEY));
}

function parsePrinter(rawJson: string | null, legacy: string | null): PrinterSettings {
  let raw: Partial<PrinterSettings> | null = null;
  try {
    raw = JSON.parse(rawJson ?? "null") as Partial<PrinterSettings> | null;
  } catch {
    /* réglage illisible : défaut */
  }
  const format =
    [raw?.format, legacy].find((f): f is LabelFormat => !!f && LABEL_FORMATS.some((x) => x.code === f)) ??
    DEFAULT_PRINTER.format;
  return {
    mode: raw?.mode === "brother" ? "brother" : "systeme",
    roll: raw?.roll === "continu" ? "continu" : "prdecoupe",
    format,
  };
}

export function usePrinter(): [PrinterSettings, (p: Partial<PrinterSettings>) => void] {
  const raw = useStored(KEY);
  const legacy = useStored(OLD_FORMAT_KEY);
  const p = useMemo(() => parsePrinter(raw, legacy), [raw, legacy]);
  const update = useCallback((patch: Partial<PrinterSettings>) => {
    writeStored(KEY, JSON.stringify({ ...readPrinter(), ...patch }));
  }, []);
  return [p, update];
}

/** Préparateur choisi en dernier sur cet appareil (tablette partagée : la même personne enchaîne souvent). */
const PREP_KEY = "altair.etiquettes.preparateur";
/** Dernier préparateur de cet appareil, s'il fait encore partie de la liste proposée ; sinon "". */
export function useLastPreparer(names: readonly { name: string }[]): string {
  const last = useStored(PREP_KEY);
  return last && names.some((p) => p.name === last) ? last : "";
}
export function saveLastPreparer(name: string) {
  writeStored(PREP_KEY, name);
}

/** Produits imprimés récemment sur cet appareil : affichés en premier. */
const RECENT_KEY = "altair.etiquettes.recents";
export function useRecents(): string[] {
  const raw = useStored(RECENT_KEY);
  return useMemo(() => parseStringList(raw).slice(0, 12), [raw]);
}
export function pushRecent(key: string) {
  writeStored(
    RECENT_KEY,
    JSON.stringify([key, ...parseStringList(readStored(RECENT_KEY)).filter((k) => k !== key)].slice(0, 12)),
  );
}
