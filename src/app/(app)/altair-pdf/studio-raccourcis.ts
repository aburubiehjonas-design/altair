"use client";
/** Clavier (« / » cherche, Échap referme) et fichiers lâchés à côté du cadre. */
import { useEffect, type RefObject } from "react";
import type { AtRisk } from "./leaving";

export function useRaccourcis(
  leave: () => void,
  riskRef: RefObject<AtRisk | null>,
  search: RefObject<HTMLInputElement | null>,
) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, select");
      if (e.key === "/" && !typing) {
        if (riskRef.current?.files) return;
        e.preventDefault();
        leave();
        setTimeout(() => search.current?.focus(), 0);
      }
      // Un fichier est ouvert : Échap ne ferme plus l'outil, elle emportait tout le travail en cours.
      if (e.key === "Escape" && !typing && !riskRef.current?.files) leave();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leave, riskRef, search]);

  // Un PDF lâché à côté du cadre était ouvert par le navigateur à la place d'ALTAIR.
  useEffect(() => {
    const keep = (e: globalThis.DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "none";
    };
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);
}
