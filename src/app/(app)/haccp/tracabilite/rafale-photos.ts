"use client";
/** Photos d'étiquettes prises à la suite : gardées sur l'appareil, puis envoyées une par une. */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { recordTraceQuickAction } from "../actions";
import { CLE_ENVOI, avecDelai, sansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";
import { haccpWait } from "../offline-sync";
import type { FormState } from "@/components/ui/action-form";
import { LABEL_PHOTO, preparerPhotos } from "@/lib/web/shrink-photo";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { TRACE_USAGES } from "@/lib/haccp/usages-dates";
import { dropBurstPhoto, keepBurstPhoto, readBurstPhotos } from "@/lib/haccp/burst-photos";

/** Photos gardées dans le navigateur avant l'enregistrement : au-delà, le téléphone risque de manquer de mémoire. */
export const MAX_BURST = 40;
/** `cle` : même clé à chaque essai de la même photo, le serveur ne l'enregistre jamais deux fois. */
export type Shot = { blob: Blob; url: string; cle: string; at: number; kept: boolean };

export function useRafale(establishmentId: string) {
  const router = useRouter();
  const [usage, setUsage] = useState("reception");
  const usageRef = useRef(usage);
  useEffect(() => {
    usageRef.current = usage;
  }, [usage]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ecartees, setEcartees] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null);
  const shotsRef = useRef(shots);
  useEffect(() => {
    shotsRef.current = shots;
  }, [shots]);
  const full = shots.length >= MAX_BURST;
  // Tour 8 : photos prises puis perdues (appareil photo qui vide la mémoire, onglet touché) : elles reviennent 3 heures.
  const [resumed, setResumed] = useState<{ n: number; at: number } | null>(null);
  useEffect(() => {
    let gone = false;
    void readBurstPhotos(establishmentId).then((l) => {
      if (gone || !l.length) return;
      setShots((p) => {
        const here = new Set(p.map((x) => x.cle));
        const back = l
          .filter((x) => !here.has(x.cle))
          .map((x) => ({ blob: x.blob, url: URL.createObjectURL(x.blob), cle: x.cle, at: x.at, kept: true }));
        return [...back, ...p].slice(0, MAX_BURST);
      });
      setResumed({ n: l.length, at: l[0]!.at });
      // C01-091 : le moment choisi revient avec les photos ; « Mis à décongeler » repartait en « Réception ».
      const moment = l.at(-1)!.usage;
      if (moment && TRACE_USAGES.some((u) => u.code === moment)) setUsage(moment);
    });
    return () => {
      gone = true;
    };
  }, [establishmentId]);

  // Photos que l'appareil n'a pas pu garder : on prévient avant de quitter la page, et on libère la mémoire en partant.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (shotsRef.current.some((s) => !s.kept)) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      for (const s of shotsRef.current) URL.revokeObjectURL(s.url);
    };
  }, []);

  const add = async (files: FileList | null) => {
    const list = Array.from(files ?? []);
    if (!list.length) return;
    setPreparing(true);
    setError(null);
    setEcartees(null);
    setSaved(0);
    // Tour 16 : une photo illisible est écartée ici ; gardée, elle bloquait l'enregistrement de toutes les suivantes.
    const probleme = await preparerPhotos(list, {
      taille: LABEL_PHOTO,
      places: MAX_BURST - shotsRef.current.length,
      prete: async (blob) => {
        const cle = crypto.randomUUID(),
          at = Date.now();
        const kept = await keepBurstPhoto({ cle, establishmentId, at, blob, usage: usageRef.current });
        const shot = { blob, url: URL.createObjectURL(blob), cle, at, kept };
        setShots((p) => [...p, shot]); // chaque photo apparaît dès qu'elle est prête
      },
    });
    setEcartees(probleme);
    setPreparing(false);
  };
  const remove = ({ url, cle }: Shot) => {
    void dropBurstPhoto(cle);
    setShots((p) => {
      URL.revokeObjectURL(url);
      return p.filter((s) => s.url !== url);
    });
  };
  const clear = async () => {
    if (!(await askConfirm(`Retirer les ${shots.length} photos ? Rien n'a encore été enregistré.`))) return;
    setResumed(null);
    for (const s of shots) void dropBurstPhoto(s.cle);
    setShots((p) => {
      for (const s of p) URL.revokeObjectURL(s.url);
      return [];
    });
  };

  const chooseUsage = (code: string) => {
    setUsage(code);
    for (const s of shots)
      if (s.kept) void keepBurstPhoto({ cle: s.cle, establishmentId, at: s.at, blob: s.blob, usage: code });
  };

  /** Une requête par photo : la limite d'envoi du serveur s'applique photo par photo, et une erreur garde les photos restantes. */
  const save = async () => {
    if (!shots.length) return;
    setSaving(true);
    setError(null);
    let n = 0;
    let coupure = false;
    for (const s of shots) {
      setProgress({ n: n + 1, total: shots.length });
      const fd = new FormData();
      fd.set("establishmentId", establishmentId);
      fd.set("usage", usage);
      fd.set("photo", s.blob, "etiquette.jpg");
      // C01-090 : la photo garde son heure. L'âge plutôt que l'heure : l'horloge de l'appareil peut être fausse.
      fd.set("age", String(Math.max(0, Date.now() - s.at)));
      fd.set(CLE_ENVOI, s.cle);
      // Coupure réseau : les photos restent à l'écran, le bouton se libère (audit HACCP du 23/12).
      const r = await sansCoupure((_: FormState, f: FormData) => avecDelai(recordTraceQuickAction(f), haccpWait(f)))(
        { status: "idle", message: null },
        fd,
      );
      if (r.status !== "success") {
        // Refus du serveur (et non coupure) : le prochain essai est un nouvel envoi.
        coupure = estMessageCoupure(r.message);
        if (!coupure) {
          const cle = crypto.randomUUID();
          void dropBurstPhoto(s.cle);
          void keepBurstPhoto({ cle, establishmentId, at: s.at, blob: s.blob, usage });
          setShots((all) => all.map((x) => (x.url === s.url ? { ...x, cle } : x)));
        }
        setError(r.message ?? "Enregistrement impossible.");
        break;
      }
      n++;
      remove(s);
    }
    if (n) setResumed(null);
    setSaved(n);
    setSaving(false);
    setProgress(null);
    // Sans réseau, actualiser remplaçait la page par l'écran d'erreur du navigateur, travail en cours perdu (C14-194).
    if (n && !coupure) router.refresh();
  };
  return {
    usage,
    shots,
    preparing,
    saving,
    saved,
    error,
    ecartees,
    progress,
    full,
    resumed,
    add,
    remove,
    clear,
    chooseUsage,
    save,
  };
}
export type Rafale = ReturnType<typeof useRafale>;
