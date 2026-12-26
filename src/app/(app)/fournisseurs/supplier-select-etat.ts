"use client";
/** Fournisseurs à cocher : choix, fenêtres et envoi (voir `supplier-select.tsx`). */
import { useRef, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { SupplierDeletionPreview } from "@/lib/services/purchasing/supplier-deletion";
import { deleteSuppliersAction, previewSupplierDeletionAction, setSuppliersFamilyAction } from "./actions";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";
import { ouvrirFenetre } from "@/lib/web/fermer-fenetre";

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;

type Item = { id: string; name: string; card: ReactNode };
export type GroupeFournisseurs = { family: string; items: Item[] };

export type ChoixFournisseurs = ReturnType<typeof useChoixFournisseurs>;

export function useChoixFournisseurs(groups: GroupeFournisseurs[]) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const famDialog = useRef<HTMLDialogElement>(null);
  const items = groups.flatMap((g) => g.items);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<SupplierDeletionPreview | null>(null);
  const [family, setFamily] = useState("");
  const [famOpen, setFamOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const all = items.length > 0 && items.every((x) => selected.has(x.id));

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const stop = () => {
    setSelecting(false);
    setSelected(new Set());
    setError(null);
  };
  const ask = () =>
    start(async () => {
      setError(null);
      setDone(null);
      const r = await envoiSansCoupure(previewSupplierDeletionAction([...selected]), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setPreview(r.preview);
      ouvrirFenetre(dialog.current);
    });
  const confirm = () =>
    start(async () => {
      if (!preview) return;
      const r = await envoiSansCoupure(
        deleteSuppliersAction(
          preview.lines.map((l) => l.id),
          preview.totals.prices,
        ),
        { ok: false as const, error: GESTE_COUPURE },
      );
      if (!r.ok) {
        setError(r.error);
        dialog.current?.close();
        return;
      }
      dialog.current?.close();
      setDone(`${plural(r.deleted + r.keptAsName, "fournisseur supprimé", "fournisseurs supprimés")}.`);
      setPreview(null);
      stop();
      router.refresh();
    });
  const openFamily = () => {
    setError(null);
    setDone(null);
    setFamily("");
    setFamOpen(true);
    ouvrirFenetre(famDialog.current);
  };
  const applyFamily = () =>
    start(async () => {
      const r = await envoiSansCoupure(setSuppliersFamilyAction([...selected], family), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        setError(r.error);
        famDialog.current?.close();
        return;
      }
      famDialog.current?.close();
      setDone(
        `${plural(r.updated, "fournisseur rangé", "fournisseurs rangés")} ${r.family ? `dans « ${r.family} »` : "sans famille"}.`,
      );
      stop();
      router.refresh();
    });

  return {
    dialog,
    famDialog,
    items,
    selecting,
    setSelecting,
    selected,
    setSelected,
    preview,
    setPreview,
    family,
    setFamily,
    famOpen,
    setFamOpen,
    error,
    done,
    setDone,
    pending,
    all,
    toggle,
    stop,
    ask,
    confirm,
    openFamily,
    applyFamily,
  };
}
