"use client";
import { useEffect } from "react";
import { useReportWebVitals } from "next/web-vitals";

/**
 * Mesures des vrais utilisateurs (audit performance PERF-15, v0.643) : LCP, INP, CLS, FCP, TTFB et erreurs du navigateur
 * ou de l'appli, gardées en mémoire puis envoyées à ALTAIR (`/api/mesures`) quand l'écran passe en arrière-plan.
 * Aucun service extérieur, aucune personne identifiée : seulement l'écran (identifiants retirés côté serveur).
 */
type Item = { metric: string; path: string; value?: number | null; message?: string | null };
const queue: Item[] = [];
let errors = 0;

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

export function VitalsReporter() {
  useReportWebVitals((m) => {
    if (m.name === "LCP" || m.name === "INP" || m.name === "CLS" || m.name === "FCP" || m.name === "TTFB")
      push({
        metric: m.name,
        path: location.pathname,
        value: Math.round(m.value * (m.name === "CLS" ? 1000 : 1)) / (m.name === "CLS" ? 1000 : 1),
      });
  });
  useEffect(() => {
    const err = (message: string) => {
      if (errors++ >= 5) return;
      push({ metric: "error", path: location.pathname, message: message.slice(0, 500) });
    };
    const onError = (e: ErrorEvent) =>
      err(`${e.message || "Erreur"}${e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : ""}`);
    const onRejection = (e: PromiseRejectionEvent) =>
      err(
        `Promesse rejetée : ${e.reason instanceof Error ? `${e.reason.name}: ${e.reason.message}` : String(e.reason)}`,
      );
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
