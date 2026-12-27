"use client";
/** Comptage d'inventaire : totaux, chiffrage estimé et produits affichés. */
import { trouveMots } from "@/lib/format/sans-accent";
import { closeNames } from "@/lib/purchasing/product-search";
import { useMemo } from "react";
import { D } from "@/lib/finance";
import { INVENTORY_GROUPS } from "@/lib/stock/inventory-groups";
import { compareZones, zoneOf } from "@/lib/stock/storage-zones";
import { EMPTY_ENTRY, entryInvalid, entryTotal, keepOnDevice, type CountRow } from "./comptage-commun";
import type { Comptage } from "./comptage-etat";

export type Calculs = ReturnType<typeof useCalculs>;

export function useCalculs({ id, rows, entries, setEntries, setTouched, byZone, cat, q, onlyTodo }: Comptage) {
  // Totaux calculés une fois par saisie (et non à chaque lecture : compteurs, puces, chiffrage, filtres).
  const totals = useMemo(
    () => new Map(rows.map((r) => [r.itemId, entryTotal(entries[r.itemId], r.packSize)] as const)),
    [rows, entries],
  );
  const totalOf = (r: CountRow) => totals.get(r.itemId) ?? null;
  const invalidOf = (r: CountRow) => entryInvalid(entries[r.itemId]);
  const counted = rows.filter((r) => totalOf(r) !== null).length;
  const faulty = rows.filter(invalidOf);
  const invalid = faulty.length > 0;

  const chipOf = (r: CountRow) => (byZone ? zoneOf(r.zone) : r.category);
  const chips = useMemo(() => {
    if (byZone) return [...new Set(rows.map((r) => zoneOf(r.zone)))].sort(compareZones).map((z) => [z, z] as const);
    const m = new Map(rows.map((r) => [r.category, r.categoryLabel]));
    return INVENTORY_GROUPS.filter((g) => m.has(g.code)).map((g) => [g.code, g.label] as const);
  }, [rows, byZone]);
  // Chiffrage estimé pendant le comptage (dernier prix connu) ; la valeur définitive est calculée à la validation.
  const estimate = useMemo(() => {
    const by = new Map<string, D>();
    let total = new D(0);
    let noPrice = 0;
    for (const r of rows) {
      const t = totalOf(r);
      if (t === null) continue;
      if (!r.unitPrice) {
        // Compté à 0 : aucun prix à chercher, il reste compté (C03-297).
        if (t.gt(0)) noPrice += 1;
        continue;
      }
      const v = t.times(r.unitPrice);
      by.set(r.category, (by.get(r.category) ?? new D(0)).plus(v));
      total = total.plus(v);
    }
    return { by, total, noPrice };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- totalOf lit rows et entries, déjà listés
  }, [rows, entries]);
  const clearUnpriced = () => {
    const ids = rows.filter((r) => !r.unitPrice && totalOf(r)?.gt(0)).map((r) => r.itemId);
    if (!ids.length) return;
    setTouched((t) => new Set([...t, ...ids]));
    const emptied = Object.fromEntries(ids.map((i) => [i, EMPTY_ENTRY]));
    setEntries((v) => ({ ...v, ...emptied }));
    keepOnDevice(id, (kept) => ({ ...kept, ...emptied }));
  };
  const needle = q.trim().toLowerCase();
  const matches = (r: CountRow) => trouveMots(`${r.name} ${r.family ?? ""}`, needle);
  // Rien trouvé (« mozarella ») : les noms les plus proches, annoncés comme tels (C03-301).
  const close =
    needle && !rows.some(matches)
      ? closeNames(
          rows.map((r) => r.name),
          needle,
        )
      : null;
  const shown = rows.filter(
    (r) =>
      (!cat || chipOf(r) === cat) &&
      (!onlyTodo || totalOf(r) === null) &&
      (!needle || (close ? close.has(r.name) : matches(r))),
  );
  const groups = new Map<string, CountRow[]>();
  for (const r of shown) {
    const key = r.family ?? "Autres";
    const k = cat ? key : `${byZone ? zoneOf(r.zone) : r.categoryLabel} · ${key}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const ordered = [...groups.entries()].sort(
    ([x], [y]) =>
      (byZone && !cat ? compareZones(x.split(" · ")[0]!, y.split(" · ")[0]!) : 0) || x.localeCompare(y, "fr"),
  );
  return { totalOf, counted, faulty, invalid, chipOf, chips, estimate, clearUnpriced, shown, close, ordered };
}
