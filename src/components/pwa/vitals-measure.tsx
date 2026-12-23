"use client";
import { useReportWebVitals } from "next/web-vitals";

/** Branche la mesure de Next (web-vitals) ; chargé à part par `VitalsReporter`, après l'affichage. */
export function VitalsMeasure({ onMetric }: { onMetric: (m: { name: string; value: number }) => void }) {
  useReportWebVitals(onMetric);
  return null;
}
