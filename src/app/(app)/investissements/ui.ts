import { Money, formatEUR } from "@/lib/finance";
import type { Verdict } from "@/lib/investments/rules";

export const VERDICT_TONE: Record<Verdict, "success" | "warning" | "danger" | "neutral" | "info"> = {
  confortable: "success",
  juste: "warning",
  insuffisant: "danger",
  sans_emprunt: "info",
  inconnu: "neutral",
};
export const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "info"> = {
  etude: "info",
  retenu: "success",
  abandonne: "neutral",
  realise: "success",
};
export const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
export const fr = (v: string | null, unit = "") => (v === null ? "Donnée manquante" : `${v.replace(".", ",")}${unit}`);
