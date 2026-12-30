"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { notifyStored, useStored } from "@/lib/react/use-stored";
import { flushReadings, isOffline, personOnScreen, protegerStockage, useRepriseEnvoi } from "./offline-sync";
import { OFFLINE_KEY, pendingCount, readQueue, writeQueue, type OfflineBatch } from "@/lib/haccp/offline-queue";
import { pluriel } from "@/lib/format/pluriel";
import { suiteNonConforme } from "@/lib/haccp/ton-reponse";

/** File des tournées saisies hors ligne : gardées sur l'appareil, envoyées au retour du réseau (une seule fois chacune). */
export function useOfflineRounds(establishmentId: string) {
  const raw = useStored(OFFLINE_KEY);
  const queue = useMemo(() => readQueue({ getItem: () => raw, setItem: () => {} }), [raw]);
  const [notice, setNotice] = useState<{ tone: "success" | "danger" | "warning"; text: string } | null>(null);
  const store = () => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  };
  const [others, setOthers] = useState<string[]>([]);
  const reprise = useRepriseEnvoi();
  const flush = useCallback(
    async function envoyer() {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const r = await flushReadings();
      setOthers(r.others);
      reprise(r.coupe, r.sent, () => void envoyer());
      if (r.refused) setNotice({ tone: "danger", text: `Relevé hors ligne refusé : ${r.refused}` });
      else if (r.sent)
        setNotice({
          tone: r.nonConform ? "warning" : "success",
          text: `${pluriel(r.sent, "relevé saisi hors ligne envoyé", "relevés saisis hors ligne envoyés")}${suiteNonConforme(r.nonConform)}.`,
        });
    },
    [reprise],
  );
  useEffect(() => {
    void flush();
    const on = () => void flush();
    window.addEventListener("online", on);
    // Wi-Fi « connecté » sans Internet : l'évènement « online » ne vient jamais, on réessaie donc régulièrement.
    const timer = window.setInterval(on, 60_000);
    return () => {
      window.removeEventListener("online", on);
      window.clearInterval(timer);
    };
  }, [flush]);
  const keep = (b: OfflineBatch) => {
    const q = [...readQueue(store()), { ...b, person: personOnScreen() }];
    if (!writeQueue(store(), q)) {
      setNotice({
        tone: "danger",
        text: "Pas de réseau et stockage de l'appareil indisponible : notez les relevés et saisissez-les au retour du réseau.",
      });
      return false;
    }
    notifyStored();
    protegerStockage();
    setNotice({
      tone: "warning",
      text: isOffline()
        ? `Pas de réseau : ${pluriel(b.entries.length, "relevé gardé")} sur l'appareil avec l'heure de saisie. Envoi automatique au retour du réseau.`
        : `Envoi impossible pour le moment : ${pluriel(b.entries.length, "relevé gardé")} sur l'appareil avec l'heure de saisie. Envoi automatique dès que le serveur répond.`,
    });
    return true;
  };
  const dropFailed = () => {
    // Seulement les refus de cet établissement : ceux d'un autre restaurant n'ont pas été montrés.
    const q = readQueue(store()).filter((b) => !b.error || b.establishmentId !== establishmentId);
    writeQueue(store(), q);
    notifyStored();
    setNotice(null);
  };
  const retryFailed = () => {
    writeQueue(
      store(),
      readQueue(store()).map((b) => (b.establishmentId === establishmentId ? { ...b, error: null } : b)),
    );
    notifyStored();
    setNotice(null);
    void flush();
  };
  const mine = queue.filter((b) => b.establishmentId === establishmentId && !others.includes(b.id));
  const failedN = pendingCount(mine.filter((b) => b.error));
  return {
    pending: pendingCount(mine),
    waiting: pendingCount(mine) - failedN,
    failed: failedN
      ? `${pluriel(failedN, "relevé pas enregistré", "relevés pas enregistrés")} : ${mine.find((b) => b.error)?.error}`
      : "",
    notice,
    keep,
    clearNotice: () => setNotice(null),
    flush: () => void flush(),
    dropFailed,
    retryFailed,
    refused: mine.filter((b) => b.error),
  };
}
