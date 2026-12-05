"use client";
import { useEffect } from "react";
import { tabletPingAction } from "./actions";

/**
 * La tablette se signale chaque minute (statut « en ligne » et dernière activité dans le menu Tablettes).
 * Si elle a été retirée entre-temps, elle revient à l'écran d'appairage.
 */
export function TabletHeartbeat() {
  useEffect(() => {
    const beat = async () => {
      try { if (!(await tabletPingAction())) window.location.assign("/tablette"); } catch { /* hors ligne : on réessaie à la minute suivante */ }
    };
    const id = setInterval(beat, 60_000);
    return () => clearInterval(id);
  }, []);
  return null;
}
