"use client";
import { usePathname, useSearchParams } from "next/navigation";
import "./menu-rail.css";

/**
 * Semaine du planning sur tablette couchée : le menu est en icônes dès le premier affichage (C10-072). Avant, la règle
 * attendait la grille, qui arrive après le menu : tout l'écran glissait de 140 px pendant l'ouverture. Se place avant le menu.
 */
export function PlanningMenuRail() {
  const vue = useSearchParams().get("vue");
  const week = usePathname() === "/planning" && !["jour", "heures", "mois"].includes(vue ?? "");
  return week ? <span hidden data-planning-week /> : null;
}
