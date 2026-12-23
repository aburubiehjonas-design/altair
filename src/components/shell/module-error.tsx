"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, buttonClass } from "@/components/ui/primitives";
import { estErreurNouvelleVersion, rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";
import { signalerErreur } from "@/lib/web/signaler-erreur";

/** Demande déjà remplie : la page en cause et la référence, pour que la personne n'ait rien à recopier. */
const reportHref = (digest?: string) =>
  `/idees?${new URLSearchParams({
    depuis: window.location.pathname,
    type: "probleme",
    sujet: `Une erreur s'affiche${digest ? ` (référence ${digest})` : ""}`,
  })}`;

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
  useEffect(() => {
    if (estErreurNouvelleVersion(error) && rechargerSiNouvelleVersion(error)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rechargement refusé (déjà fait il y a moins d'une minute, sessionStorage) : écran d'erreur habituel
    setMiseAJour(false);
    signalerErreur(error);
    console.error(`[${module}] erreur d'affichage`, error.digest ?? error.message);
  }, [error, module]);
  if (miseAJour)
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-border p-6" role="status" data-mise-a-jour>
        <h1 className="text-lg font-semibold">ALTAIR vient d&apos;être mis à jour</h1>
        <p className="mt-2 text-sm text-muted">La page se recharge pour afficher la nouvelle version.</p>
      </div>
    );
  return (
    <div
      className="mx-auto max-w-lg rounded-2xl border border-danger/40 bg-danger/5 p-6"
      role="alert"
      data-module-error={module}
    >
      <h1 className="text-lg font-semibold text-danger">{module} : une erreur est survenue</h1>
      <p className="mt-2 text-sm text-muted">
        L&apos;opération n&apos;a pas abouti et aucune donnée partielle n&apos;a été affichée. Vos autres modules
        fonctionnent normalement.
        {error.digest && (
          <>
            {" "}
            Référence à donner au support : <code>{error.digest}</code>.
          </>
        )}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="secondary" onClick={reset}>
          Réessayer
        </Button>
        <Link href={home} className={buttonClass("ghost")}>
          Retour à {module}
        </Link>
        {/* Une tablette appairée n'ouvre pas la page des demandes : la référence suffit au responsable. */}
        {!document.querySelector("[data-tablet]") && (
          <Link href={reportHref(error.digest)} className={buttonClass("ghost")} data-report-error>
            Signaler ce problème
          </Link>
        )}
      </div>
    </div>
  );
}
