"use client";
import { useEffect, useState, type ComponentType } from "react";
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

type Metric = { name: string; value: number };
function onMetric(m: Metric) {
  if (m.name === "LCP" || m.name === "INP" || m.name === "CLS" || m.name === "FCP" || m.name === "TTFB")
    push({
      metric: m.name,
      path: location.pathname,
      value: Math.round(m.value * (m.name === "CLS" ? 1000 : 1)) / (m.name === "CLS" ? 1000 : 1),
    });
}

/** Au repos du navigateur, ou après 3 s (Safari n'a pas `requestIdleCallback`). */
function whenIdle(run: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(run, { timeout: 5000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(run, 3000);
  return () => clearTimeout(id);
}

export function VitalsReporter() {
  // Le code de mesure (4 Ko) arrive après l'affichage : le navigateur garde les mesures déjà faites et les lui remet
  // (audit vitesse 23/12/2026, chantier 10). L'écoute des erreurs, elle, est posée tout de suite.
  const [Measure, setMeasure] = useState<ComponentType<{ onMetric: (m: Metric) => void }> | null>(null);
  useEffect(
    () =>
      whenIdle(() => {
        import("./vitals-measure").then(
          (m) => setMeasure(() => m.VitalsMeasure),
          () => undefined,
        );
      }),
    [],
  );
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
  return Measure ? <Measure onMetric={onMetric} /> : null;
}
