"use client";
/** Références fournisseurs à cocher : choix, fenêtre ouverte et envoi (voir `offer-bulk.tsx`). */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bulkOffersAction } from "@/app/(app)/achats/mercuriales/actions";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";
import { ouvrirFenetre } from "@/lib/web/fermer-fenetre";

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("fr-FR")} ${n > 1 ? many : one}`;
type Dialog = "family" | "category" | "vat" | "delete" | null;

export type OffresProps = {
  pageIds: string[];
  allIds: string[];
  families: string[];
  categories: { code: string; label: string }[];
  canHide: boolean;
  canRemove: boolean;
  canClassify: boolean;
  /** Taux proposés ; vide : la personne ne peut pas changer la TVA. */
  vatOptions?: { value: string; label: string }[];
};

export type ChoixOffres = ReturnType<typeof useChoixOffres>;

export function useChoixOffres({
  pageIds,
  allIds,
  categories,
}: Pick<OffresProps, "pageIds" | "allIds" | "categories">) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Dialog>(null);
  const [family, setFamily] = useState("");
  const [category, setCategory] = useState(categories[0]?.code ?? "");
  const [vat, setVat] = useState("0.055");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const toggle = (id: string) =>
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const setMany = (ids: string[], on: boolean) =>
    setSelected((cur) => {
      const n = new Set(cur);
      for (const id of ids) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });
  const stop = () => {
    setSelecting(false);
    setSelected(new Set());
    setError(null);
  };
  const pageAll = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const everything = allIds.length > pageIds.length && allIds.every((id) => selected.has(id));

  const show = (d: Dialog) => {
    setError(null);
    setDone(null);
    setOpen(d);
    if (d === "family") setFamily("");
    ouvrirFenetre(dialog.current);
  };
  const run = (kind: "hide" | "show" | "delete" | "family" | "category" | "vat", value?: string) =>
    start(async () => {
      setError(null);
      setDone(null);
      const r = await envoiSansCoupure(bulkOffersAction([...selected], kind, value), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      dialog.current?.close();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setDone(r.message);
      stop();
      router.refresh();
    });
  const n = selected.size;
  /** « Sélectionner » : les cases apparaissent, le message du dernier envoi s'efface. */
  const commencer = () => {
    setSelecting(true);
    setDone(null);
  };
  /** Tout cocher sur toutes les pages du filtre, ou tout décocher. */
  const toutesLesPages = () => (everything ? setSelected(new Set()) : setMany(allIds, true));

  return {
    dialog,
    selecting,
    selected,
    open,
    setOpen,
    family,
    setFamily,
    category,
    setCategory,
    vat,
    setVat,
    error,
    done,
    pending,
    toggle,
    setMany,
    stop,
    pageAll,
    everything,
    show,
    run,
    n,
    commencer,
    toutesLesPages,
  };
}
