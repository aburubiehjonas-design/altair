"use client";
import Link from "next/link";
import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
// Pas `primitives` : chaque page télécharge cet écran d'avance, et tous les champs de saisie venaient avec (tour 233).
import { buttonClass } from "@/components/ui/button-class";
import { estErreurNouvelleVersion, rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";
import { showToast } from "@/components/ui/toast";
import { ENVOI_COUPURE, ENVOI_MUET, estCoupureReseau, serveurMuet } from "@/lib/web/coupure-reseau";
import { useReprisePanne } from "@/lib/web/reprise-panne";
import { SAISIE_A_REMETTRE } from "@/lib/web/saisie-signaux";
import { refusAcces } from "@/lib/web/refus-acces";
import { signalerErreur } from "@/lib/web/signaler-erreur";

/** Demande déjà remplie : la page en cause et la référence, pour que la personne n'ait rien à recopier. */
const reportHref = (digest?: string) =>
  `/idees?${new URLSearchParams({
    depuis: window.location.pathname,
    type: "probleme",
    sujet: `Une erreur s'affiche${digest ? ` (référence ${digest})` : ""}`,
  })}`;

/** Une reprise automatique au plus toutes les 0,7 seconde : une page qui échoue encore montre l'écran, sans boucler. */
let derniereReprise = 0;

/** Réaffiche la page, puis `KeepInput` remet la saisie et prévient ; sans lui, le message suffit. */
function reprendre(reset: () => void, muet: boolean) {
  reset();
  const detail = muet ? "muet" : undefined;
  if (window.dispatchEvent(new CustomEvent(SAISIE_A_REMETTRE, { cancelable: true, detail })))
    showToast(muet ? ENVOI_MUET : ENVOI_COUPURE, "erreur");
}

/**
 * Erreur dans un module (audit du code C-25) : le reste d'ALTAIR reste utilisable, le menu reste affiché,
 * et la personne peut réessayer ou revenir à l'accueil du module. La référence (digest) permet de retrouver
 * l'erreur dans le journal du serveur, sans montrer de détail technique.
 */
export function ModuleError({
  error,
  reset,
  module,
  home,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  module: string;
  home: string;
}) {
  // Onglet resté ouvert pendant une mise en ligne : la page se recharge seule (une fois) au lieu d'afficher une erreur.
  const [miseAJour, setMiseAJour] = useState(() => estErreurNouvelleVersion(error));
  const back = home === "/" ? "Retour à l'accueil" : `Retour à ${module}`;
  const coupure = estCoupureReseau(error);
  const muet = serveurMuet(error);
  const refus = refusAcces(error);
  const router = useRouter();
  const [depuis] = useState(() => Date.now());
  /** Page redemandée au serveur, puis `KeepInput` remet ce que l'envoi en échec contenait (appli HACCP, tour 22). */
  const reessayer = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
    window.dispatchEvent(new CustomEvent(SAISIE_A_REMETTRE, { cancelable: true, detail: { depuis } }));
  };
  const enPanne = useReprisePanne(!miseAJour && !coupure && !refus, reessayer);
  useEffect(() => {
    // Envoi sans réseau (tour 38) : ce n'est pas une panne. La page revient aussitôt, avec la saisie (`KeepInput`) et un message.
    if (coupure) {
      if (Date.now() - derniereReprise < 700) return;
      derniereReprise = Date.now();
      reprendre(reset, muet);
      return;
    }
    if (estErreurNouvelleVersion(error) && rechargerSiNouvelleVersion(error)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rechargement refusé (déjà fait il y a moins d'une minute, sessionStorage) : écran d'erreur habituel
    setMiseAJour(false);
    signalerErreur(error);
    console.error(`[${module}] erreur d'affichage`, error.digest ?? error.message);
  }, [error, module, coupure, muet, reset]);
  if (miseAJour)
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border p-6" role="status" data-mise-a-jour>
        <h1 className="text-lg font-semibold">ALTAIR vient d&apos;être mis à jour</h1>
        <p className="mt-2 text-sm text-muted">La page se recharge pour afficher la nouvelle version.</p>
      </div>
    );
  if (coupure)
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border p-6" role="alert" data-module-coupure>
        <h1 className="text-lg font-semibold">{muet ? "ALTAIR ne répond pas" : "Pas de connexion"}</h1>
        <p className="mt-2 text-sm text-muted">
          {muet
            ? "Une mise à jour est peut-être en cours. Réessayez dans une minute."
            : "La page n'a pas pu joindre ALTAIR. Vérifiez le réseau, puis réessayez."}
        </p>
        <button type="button" onClick={() => reprendre(reset, muet)} className={`${buttonClass("secondary")} mt-4`}>
          Réessayer
        </button>
      </div>
    );
  if (refus)
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border p-6" role="alert" data-module-refus>
        <h1 className="text-lg font-semibold">{refus.titre}</h1>
        <p className="mt-2 text-sm text-muted">{refus.texte}</p>
        <Link href={home} className={`${buttonClass("secondary")} mt-4`}>
          {back}
        </Link>
      </div>
    );
  return (
    <div
      className="mx-auto max-w-lg rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs sm:p-6"
      role="alert"
      data-module-error={module}
    >
      <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-danger/10 text-danger">
        <TriangleAlert className="h-5.5 w-5.5" aria-hidden />
      </span>
      <h1 className="text-lg font-semibold text-fg">Cette page ne s&apos;affiche pas</h1>
      <p className="mt-2 text-body text-fg">
        {enPanne
          ? "ALTAIR ne répond pas pour le moment. Cet écran reviendra tout seul."
          : "Le problème vient d'ALTAIR, pas de vous. Touchez « Réessayer » : cela suffit souvent."}
      </p>
      <p className="mt-2 text-sm text-muted">
        Ce qui était déjà enregistré est gardé. Si vous veniez d&apos;enregistrer quelque chose, vérifiez que c&apos;est
        bien là avant de recommencer. {!enPanne && "Vous pouvez aussi continuer sur une autre page."}
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={reessayer} className={buttonClass()}>
          Réessayer
        </button>
        <Link href={home} className={buttonClass("secondary")}>
          {back}
        </Link>
        {/* Une tablette appairée n'ouvre pas la page des demandes : la référence suffit au responsable. */}
        {!document.querySelector("[data-tablet]") && (
          <Link href={reportHref(error.digest)} className={buttonClass("ghost")} data-report-error>
            Signaler ce problème
          </Link>
        )}
      </div>
      {error.digest && (
        <p className="mt-4 border-t border-border pt-3 text-meta text-muted">
          Référence, si on vous la demande : <code>{error.digest}</code>
        </p>
      )}
    </div>
  );
}
