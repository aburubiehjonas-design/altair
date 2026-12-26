"use client";
/** L'état de l'éditeur PDF : page affichée, outil, ajout choisi, aperçu exact, annulation au clavier. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Edit, EditColor } from "@/lib/pdf-engine/annotate";
import type { PageRender } from "@/lib/pdf-engine/preview";
import type { TextLine } from "@/lib/pdf-engine/text-edit";
import { type Mode, type Typed } from "./editor-commun";
import type { EditHistory } from "./history";

type ApercuExact = (page: number, edits: Edit[]) => Promise<{ image: string } | { error: string }>;

/** Ctrl+Z et Ctrl+Y (ou Maj+Ctrl+Z), sauf pendant la frappe : le navigateur s'en charge alors dans la zone de texte. */
function useAnnulerAuClavier(undoOnce: () => void, redoOnce: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      e.preventDefault();
      if (k === "y" || e.shiftKey) redoOnce();
      else undoOnce();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [undoOnce, redoOnce]);
}

/** Page redessinée par le serveur avec ses lignes et images corrigées. */
function useApercuExact(page: number, edits: Edit[], previewEdits: ApercuExact) {
  const [exact, setExact] = useState<Record<number, { key: string; image?: string; error?: string }>>({});
  const fixes = edits.filter((e) => (e.t === "remplacer" || e.t === "image-doc") && e.p === page);
  const fixKey = fixes.length ? JSON.stringify(fixes) : "";
  const shot = exact[page];
  const exactImage = fixKey && shot?.key === fixKey ? shot.image : undefined;

  // Aperçu exact : la page est redessinée par le serveur (même code que l'enregistrement) après chaque correction.
  // Une seule demande par état de la page ; la réponse n'est gardée que si la page n'a pas changé entre-temps.
  const asked = useRef<Record<number, string>>({});
  useEffect(() => {
    if (!fixKey || asked.current[page] === fixKey) return;
    const t = setTimeout(() => {
      asked.current[page] = fixKey;
      void previewEdits(page, JSON.parse(fixKey) as Edit[]).then((res) =>
        setExact((c) => (asked.current[page] === fixKey ? { ...c, [page]: { key: fixKey, ...res } } : c)),
      );
    }, 350);
    return () => clearTimeout(t);
  }, [page, fixKey, previewEdits]);
  return { fixKey, shot, exactImage };
}

export type EtatEditeur = ReturnType<typeof useEtatEditeur>;

export function useEtatEditeur({
  loadPage,
  history,
  previewEdits,
  onTyping,
}: {
  loadPage: (page: number) => Promise<PageRender | string>;
  history: EditHistory<Edit[]>;
  previewEdits: ApercuExact;
  onTyping: (on: boolean) => void;
}) {
  const { value: edits, set: setEdits, undo, redo } = history;
  const [page, setPageRaw] = useState(1);
  const [renders, setRenders] = useState<Record<number, PageRender>>({});
  const [error, setError] = useState<string | null>(null);
  /** Pages qui n'ont pas pu être chargées, avec la raison. */
  const [missing, setMissing] = useState<Record<number, string>>({});
  const retryPage = () => setMissing((c) => Object.fromEntries(Object.entries(c).filter(([n]) => Number(n) !== page)));
  const [mode, setMode] = useState<Mode>("corriger");
  const [fixing, setFixing] = useState<TextLine | null>(null);
  /** La ligne en cours de correction n'est plus celle du document. */
  const [rewriting, setRewriting] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [color, setColor] = useState<EditColor>("noir");
  const [size, setSize] = useState(12);
  const [draft, setDraft] = useState<Edit | null>(null);
  /** Texte ou note en cours de frappe : n'entre dans les ajouts qu'une fois fini (`i` = ajout repris, sinon nouveau). */
  const [typing, setTyping] = useState<{ i: number | null; e: Typed } | null>(null);
  /** Ajout choisi (son rang) ou image du document (« doc:rang »). */
  const [picked, setPicked] = useState<number | string | null>(null);
  const [px, setPx] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const r = renders[page];
  const exact = useApercuExact(page, edits, previewEdits);
  const setPage = (n: number) => {
    setPageRaw(n);
    setError(null);
    setPicked(null);
    setTyping(null);
    setFixing(null);
  };
  const undoOnce = useCallback(() => {
    setPicked(null);
    undo();
  }, [undo]);
  const redoOnce = useCallback(() => {
    setPicked(null);
    redo();
  }, [redo]);

  useAnnulerAuClavier(undoOnce, redoOnce);

  useEffect(() => {
    if (renders[page] || missing[page]) return;
    let live = true;
    void loadPage(page).then((res) => {
      if (!live) return;
      if (typeof res === "string") setMissing((c) => ({ ...c, [page]: res }));
      else {
        setRenders((c) => ({ ...c, [page]: res }));
        // Un formulaire s'ouvre prêt à remplir.
        if (page === 1 && res.fields.length) setMode((m) => (m === "corriger" ? "champ" : m));
      }
    });
    return () => {
      live = false;
    };
  }, [page, renders, missing, loadPage]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPx(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [r]);

  // Un texte en cours de frappe n'est pas encore dans les ajouts : « Enregistrer » et la sortie doivent en tenir compte.
  const pending = (fixing !== null && rewriting) || !!typing?.e.v.trim();
  useEffect(() => {
    onTyping(pending);
    return () => onTyping(false);
  }, [pending, onTyping]);

  const scale = r ? px / r.widthPt : 1;
  const hasFields = Object.values(renders).some((x) => x.fields.length);
  return {
    edits,
    setEdits,
    history,
    undoOnce,
    redoOnce,
    page,
    setPage,
    r,
    box,
    scale,
    hasFields,
    error,
    setError,
    unread: missing[page],
    retryPage,
    setRewriting,
    mode,
    setMode,
    fixing,
    setFixing,
    zoom,
    setZoom,
    color,
    setColor,
    size,
    setSize,
    draft,
    setDraft,
    typing,
    setTyping,
    picked,
    setPicked,
    ...exact,
  };
}
