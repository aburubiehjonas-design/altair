"use client";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { showToast } from "@/components/ui/toast";
import { onOfflineClick } from "@/lib/pwa/lien-sans-reseau";

const heure = () =>
  new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const FENETRE = "[data-planning-modal]";

/** « Fermer » une fenêtre du planning demande une page : sans réseau, elle s'efface ici, et se ferme pour de bon au retour. */
function fermerSurPlace(e: MouseEvent) {
  const x = navigator.onLine ? null : (e.target as Element | null)?.closest?.(`${FENETRE} a[aria-label="Fermer"]`);
  const fenetre = x?.closest<HTMLElement>(FENETRE);
  if (!fenetre) return onOfflineClick(e);
  e.preventDefault();
  e.stopPropagation();
  fenetre.hidden = true;
}

/**
 * Responsable en cave ou en réserve (appli Planning, tour 241) : toucher un jour ou un shift sans réseau remplaçait le planning
 * par l'erreur du navigateur, dont l'appli iPhone ne sort pas. L'écran reste lisible, daté, et le retour du réseau est annoncé.
 */
export function EquipeSansReseau({ partout }: { /** Appli PLANNING : tous ses écrans. */ partout: boolean }) {
  const path = usePathname();
  const actif = partout || /^\/(?:planning|equipe)(?:\/|$)/.test(path);
  const [depuis, setDepuis] = useState<string | null>(null);
  useEffect(() => {
    if (!actif) return;
    const coupe = () => setDepuis((d) => d ?? heure());
    const revenu = () => {
      setDepuis(null);
      for (const f of document.querySelectorAll<HTMLElement>(`${FENETRE}[hidden]`))
        f.querySelector<HTMLAnchorElement>('a[aria-label="Fermer"]')?.click();
      showToast("Réseau revenu : vous pouvez continuer.");
    };
    if (!navigator.onLine) coupe();
    window.addEventListener("offline", coupe);
    window.addEventListener("online", revenu);
    window.addEventListener("click", fermerSurPlace, true);
    return () => {
      window.removeEventListener("offline", coupe);
      window.removeEventListener("online", revenu);
      window.removeEventListener("click", fermerSurPlace, true);
    };
  }, [actif]);
  if (!actif || !depuis) return null;
  return (
    <p
      role="status"
      data-equipe-sans-reseau
      className="mb-4 rounded-xl bg-wait-soft-2 px-4 py-2.5 text-sm font-medium text-wait-ink print:hidden"
    >
      {`Hors connexion depuis ${depuis}. Cet écran reste lisible, les changements attendront le réseau.`}
    </p>
  );
}
