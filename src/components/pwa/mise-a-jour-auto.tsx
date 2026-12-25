"use client";
import { useEffect, useState, type ComponentType } from "react";
import { rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";

/**
 * Onglet resté ouvert pendant une mise en ligne (20/12/2026) : un morceau de code ou une action de l'ancienne version
 * qui échoue HORS d'un écran d'erreur (chargement à la demande, clic) recharge la page une fois, au lieu de laisser un
 * bouton sans effet. Les écrans d'erreur (ModuleError, global-error) font de même pour les erreurs qu'ils reçoivent.
 */
export function MiseAJourAuto() {
  const [Veilles, setVeilles] = useState<ComponentType | null>(null);
  useEffect(() => {
    const onError = (e: ErrorEvent) => void rechargerSiNouvelleVersion(e.error ?? e.message);
    const onRejection = (e: PromiseRejectionEvent) => void rechargerSiNouvelleVersion(e.reason);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    // Chargé après l'écran : aucune page ne porte ce poids à l'ouverture.
    import("./apres-ecran").then(
      (m) => setVeilles(() => m.ApresEcran),
      () => {},
    );
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return Veilles && <Veilles />;
}
