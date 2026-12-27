"use client";
import { useCallback, useState } from "react";
import type { PreviewRow, PriceImportState } from "./actions";
import { applicable } from "./price-row";

/** La TVA de la fiche va changer : la ligne vaut d'être appliquée même si son prix est le même. */
const vatMoves = (r: PreviewRow) => !!r.vat && r.vat.rate !== "" && r.vat.rate !== r.vat.before;
type Preview = Extract<PriceImportState, { status: "preview" }>;

/** « Tout cocher » laisse les prix d'une autre unité que la fiche : ils se cochent un par un, une fois vérifiés (C12-272). */
export const linesToCheck = (rows: PreviewRow[], already: Set<number>) =>
  rows.filter((x) => applicable(x) && (x.status !== "unite_differente" || already.has(x.line))).map((x) => x.line);

/** Lignes cochées, produits à créer et TVA choisies dans l'aperçu, et ce qui part au serveur. */
export function usePriceChoice(state: Preview) {
  const [checked, setChecked] = useState<Set<number>>(
    () =>
      new Set(
        state.rows
          .filter((x) => applicable(x) && x.status !== "unite_differente" && (x.status !== "identique" || vatMoves(x)))
          .map((x) => x.line),
      ),
  );
  const [creating, setCreating] = useState<Set<number>>(
    () => new Set(state.rows.filter((x) => x.proposal).map((x) => x.line)),
  );
  const selected = state.rows.filter((x) => checked.has(x.line) && applicable(x));
  const toCreate = state.rows.filter((x) => x.proposal && creating.has(x.line));
  const toggleCreate = useCallback(
    (line: number) =>
      setCreating((v) => {
        const n = new Set(v);
        if (n.has(line)) n.delete(line);
        else n.add(line);
        return n;
      }),
    [],
  );
  const [vats, setVats] = useState<Record<number, string>>({});
  /** Taux changé à la main : la ligne est cochée avec, sinon le choix se perdait. */
  const chooseVat = useCallback((row: PreviewRow, rate: string) => {
    setVats((v) => ({ ...v, [row.line]: rate }));
    (applicable(row) ? setChecked : setCreating)((v) => new Set(v).add(row.line));
  }, []);
  /** Seuls le taux du fichier et celui choisi ici sont envoyés : sans eux, la fiche garde le sien ou reçoit celui de sa famille. */
  const vatSent = (x: PreviewRow) => {
    const mine = vats[x.line];
    if (mine !== undefined) return { vatRate: mine || null };
    return x.vat?.from === "fichier" ? { vatRate: x.vat.rate } : {};
  };
  const createPayload = JSON.stringify(
    toCreate.map((x) => ({
      name: x.proposal!.name,
      unit: x.proposal!.unit,
      ref: x.ref,
      priceHt: x.proposal!.priceHt,
      ...vatSent(x),
    })),
  );
  const payload = JSON.stringify(
    selected.map((x) => ({
      itemId: x.itemId,
      priceHt: x.newPrice,
      ref: x.ref,
      unit: x.unit,
      packSize: x.packSize,
      offerPriceHt: state.basis === "pack" ? x.filePrice : null,
      offerPackSize: x.filePack,
      ...vatSent(x),
    })),
  );
  const toggle = useCallback(
    (line: number) =>
      setChecked((v) => {
        const n = new Set(v);
        if (n.has(line)) n.delete(line);
        else n.add(line);
        return n;
      }),
    [],
  );

  const checkAll = (all: boolean) => {
    setChecked((v) => new Set(all ? linesToCheck(state.rows, v) : []));
    setCreating(new Set(all ? state.rows.filter((x) => x.proposal).map((x) => x.line) : []));
  };
  return {
    checked,
    creating,
    vats,
    toggle,
    toggleCreate,
    chooseVat,
    checkAll,
    payload,
    createPayload,
    prices: selected.length,
    creations: toCreate.length,
  };
}
