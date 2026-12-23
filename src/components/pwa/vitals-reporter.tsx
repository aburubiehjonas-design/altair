"use client";
import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";
import { signalerErreur } from "@/lib/web/signaler-erreur";

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : LCP, INP, CLS, FCP, TTFB et erreurs du navigateur
 * ou de l'appli, gardées en mémoire puis envoyées à ALTAIR (`/api/mesures`) quand l'écran passe en arrière-plan.
 * Aucun service extérieur appelé d'ici, aucune personne identifiée : seulement l'écran (identifiants retirés côté serveur).
 * Les erreurs partent tout de suite (src/lib/web/signaler-erreur.ts) ; le serveur les transmet masquées à Sentry (v0.840.1).
 */
type Item = { metric: string; path: string; value?: number | null };
const queue: Item[] = [];

function flush() {
  if (!queue.length) return;
  const body = JSON.stringify(queue.splice(0, 30));
  try {
    if (!navigator.sendBeacon?.("/api/mesures", new Blob([body], { type: "application/json" })))
      void fetch("/api/mesures", {
        method: "POST",
        body,
        keepalive: true,
        headers: { "Content-Type": "application/json" },
      });
  } catch {
    /* mesure perdue : sans conséquence */
  }
}

function push(i: Item) {
  queue.push(i);
  if (queue.length >= 30) flush();
}

/** Fonction fixe, jamais recréée : Next s'abonne de nouveau à chaque nouvelle fonction, et chaque mesure partait deux fois. */
const mesurer: Parameters<typeof useReportWebVitals>[0] = (m) => {
  if (m.name === "LCP" || m.name === "INP" || m.name === "CLS" || m.name === "FCP" || m.name === "TTFB")
    push({
      metric: m.name,
      path: location.pathname,
      value: Math.round(m.value * (m.name === "CLS" ? 1000 : 1)) / (m.name === "CLS" ? 1000 : 1),
    });
};

export function VitalsReporter() {
  useReportWebVitals(mesurer);
  useEffect(() => {
    const onError = (e: ErrorEvent) =>
      signalerErreur(e.error ?? e.message, e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "");
    const onRejection = (e: PromiseRejectionEvent) => signalerErreur(e.reason, "", "Promesse rejetée : ");
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
    };
  }, []);
  return null;
}
