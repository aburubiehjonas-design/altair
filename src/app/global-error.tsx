"use client";
import { useEffect, useState } from "react";
import { estErreurNouvelleVersion, rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";
import { useReprisePanne } from "@/lib/web/reprise-panne";
import { signalerErreur } from "@/lib/web/signaler-erreur";

/** Page entière redemandée au serveur : réafficher seulement l'écran rejouait la même erreur. */
const recharger = () => window.location.reload();

/**
 * Dernier filet (erreur dans la mise en page racine) : page autonome, sans le design d'ALTAIR qui n'a pas pu se charger.
 * La référence permet de retrouver l'erreur dans le journal du serveur.
 */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  // Onglet resté ouvert pendant une mise en ligne : rechargement automatique (une fois), voir src/lib/web/nouvelle-version.ts.
  const [miseAJour, setMiseAJour] = useState(() => estErreurNouvelleVersion(error));
  useEffect(() => {
    if (estErreurNouvelleVersion(error) && rechargerSiNouvelleVersion(error)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rechargement refusé (déjà fait il y a moins d'une minute, sessionStorage) : écran d'erreur habituel
    setMiseAJour(false);
    signalerErreur(error);
  }, [error]);
  const enPanne = useReprisePanne(!miseAJour, recharger);
  return (
    <html lang="fr">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          display: "grid",
          placeItems: "center",
          minHeight: "100dvh",
          margin: 0,
          padding: 16,
          textAlign: "center",
          color: "#1d1a1b",
          background: "#fbfaf7",
        }}
      >
        <main role="alert">
          <h1 style={{ fontSize: 22 }}>
            {miseAJour ? "ALTAIR vient d\u2019être mis à jour" : "ALTAIR est momentanément indisponible"}
          </h1>
          <p style={{ color: "#6b6466" }}>
            {miseAJour
              ? "La page se recharge pour afficher la nouvelle version."
              : `Rien n\u2019a été perdu. ${enPanne ? "La page reviendra toute seule." : "Réessayez dans un instant."}${error.digest ? ` Référence : ${error.digest}.` : ""}`}
          </p>
          <button
            type="button"
            onClick={recharger}
            style={{
              marginTop: 12,
              height: 44,
              padding: "0 16px",
              borderRadius: 10,
              border: "1px solid #d9d4cf",
              background: "#fff",
              fontWeight: 600,
            }}
          >
            Réessayer
          </button>
        </main>
      </body>
    </html>
  );
}
