"use client";
/** Lot et DLC lus sur la photo d'une étiquette, pré-remplis si les champs sont vides (H-11). */
import { useEffect, useRef, useState } from "react";
import { afterReading } from "@/lib/haccp/lecture-etiquette";
import { readTraceLabelAction } from "../actions";

export type LabelRead = "idle" | "busy" | "found" | "none" | "perdu";

export function useLabelReading({
  usage,
  photos,
  busy,
  complete,
}: {
  usage: string;
  photos: { blob: Blob }[];
  busy: boolean;
  complete?: { photoIds: string[] };
}) {
  const lotRef = useRef<HTMLInputElement>(null),
    dlcRef = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<LabelRead>("idle");
  // C01-190 : la date imprimée ne vaut plus une fois le produit ouvert ou décongelé. Elle ne remplit donc le champ qu'à la
  // réception ; ailleurs elle est rappelée, et l'équipe tape la date après ouverture.
  const [printedDlc, setPrintedDlc] = useState<string | null>(null);
  const usageRef = useRef(usage);
  /** Date du code scanné sur le carton : plus sûre que la lecture d'une photo, qui ne la remplace pas. */
  const scannedDlc = useRef<string | null>(null);
  /** Ce qui a été rempli d'après la photo, à distinguer de ce que l'équipe a tapé. */
  const filled = useRef({ lot: "", dlc: "" });
  /** Lecture en cours : une réponse arrivée après l'enregistrement, ou après une autre photo, ne vaut plus (C12-256). */
  const turn = useRef(0);
  /** Changement de moment : la date imprimée quitte ou retrouve son champ. */
  const follow = (code: string) => {
    usageRef.current = code;
    const field = dlcRef.current;
    if (!field || !printedDlc) return;
    if (code !== "reception" && field.value === printedDlc) field.value = "";
    else if (code === "reception" && !field.value) {
      field.value = printedDlc;
      filled.current.dlc = printedDlc;
    }
  };
  const fill = (lot: string | null, dlc: string | null) => {
    if (lotRef.current) {
      const x = afterReading(lotRef.current.value, filled.current.lot, lot);
      lotRef.current.value = x.value;
      filled.current.lot = x.filled;
    }
    if (dlcRef.current) {
      const x = afterReading(dlcRef.current.value, filled.current.dlc, usageRef.current === "reception" ? dlc : null);
      dlcRef.current.value = x.value;
      filled.current.dlc = x.filled;
    }
  };
  const readLabel = async (fd: FormData) => {
    const mine = ++turn.current;
    setRead("busy");
    try {
      const r = await readTraceLabelAction(fd);
      if (mine !== turn.current) return;
      fill(r.lot, r.dlc);
      setPrintedDlc(scannedDlc.current ?? r.dlc ?? null);
      setRead(r.lot || r.dlc ? "found" : "none");
    } catch {
      // Réseau ou serveur coupé : la photo n'a pas été lue, elle n'est pas « illisible » pour autant (tour 228).
      if (mine === turn.current) setRead("perdu");
    }
  };
  /** Code scanné sur le carton : remplit les champs vides ou remplis par la photo, jamais ce que l'équipe a tapé. */
  const scanned = (lot: string | null, dlc: string | null) => {
    if (dlc) {
      scannedDlc.current = dlc;
      setPrintedDlc(dlc);
    }
    const put = (field: HTMLInputElement | null, key: "lot" | "dlc", value: string | null) => {
      if (!field || !value || (field.value && field.value !== filled.current[key])) return;
      field.value = value;
      filled.current[key] = "";
    };
    put(lotRef.current, "lot", lot);
    put(dlcRef.current, "dlc", usageRef.current === "reception" ? dlc : null);
  };
  /** Photo retirée : ce qui vient du code scanné reste. */
  const forgetPhoto = () => {
    setRead("idle");
    setPrintedDlc(scannedDlc.current);
  };
  /** L'étiquette suivante repart de zéro. */
  const forget = () => {
    scannedDlc.current = null;
    forgetPhoto();
  };
  useEffect(() => {
    if (!complete?.photoIds.length) return;
    const fd = new FormData();
    for (const id of complete.photoIds) fd.append("photoId", id);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture de l'étiquette des photos déjà enregistrées, une fois
    void readLabel(fd);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule lecture au montage, pour les photos déjà enregistrées
  }, []);
  useEffect(() => {
    // Une seule lecture quand toutes les photos choisies sont prêtes, pas une par photo.
    if (complete || busy) return;
    if (!photos.length) {
      // Dernière photo retirée : ce qu'elle avait rempli part avec elle.
      if (!turn.current) return;
      turn.current++;
      fill(null, null);
      forgetPhoto();
      return;
    }
    const fd = new FormData();
    for (const [i, b] of photos.slice(0, 3).entries()) fd.append("photo", b.blob, `etiquette-${i + 1}.jpg`);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lecture de l'étiquette par le serveur dès qu'une photo arrive
    void readLabel(fd);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- relancer seulement quand une photo est ajoutée, pas à chaque rendu
  }, [photos.length, busy]);
  /** À appeler après l'affichage : l'étiquette est enregistrée, l'usage est revenu à la réception. */
  const backToReception = () => {
    turn.current++;
    filled.current = { lot: "", dlc: "" };
    usageRef.current = "reception";
  };
  return { lotRef, dlcRef, read, printedDlc, follow, forget, scanned, backToReception };
}
