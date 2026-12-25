import Link from "next/link";
import { buttonClass } from "@/components/ui/primitives";

/**
 * Fiche supprimée ou adresse inconnue, une fois connecté (appli MARKETING, tour 32) : ouverte depuis une ancienne
 * notification, la page introuvable du site prenait la hauteur de l'écran sous l'en-tête et son bouton passait sous la barre du bas.
 * Ici, le message est en haut, dans la page.
 */
export default function AppNotFound() {
  return (
    <div className="mx-auto max-w-md px-2 py-10 text-center" data-app-not-found>
      <h1 className="text-xl font-semibold leading-tight text-balance">Page introuvable</h1>
      <p className="mt-2 text-sm text-muted">
        Cette adresse n&apos;existe pas, ou la fiche a été supprimée ou déplacée.
      </p>
      <Link href="/" className={`${buttonClass("secondary")} mt-6`}>
        Retour à l&apos;accueil
      </Link>
    </div>
  );
}
