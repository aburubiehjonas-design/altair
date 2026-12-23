"use client";
import { useEffect, useState } from "react";
import { estErreurNouvelleVersion, rechargerSiNouvelleVersion } from "@/lib/web/nouvelle-version";
import { signalerErreur } from "@/lib/web/signaler-erreur";

/**
 * Dernier filet (erreur dans la mise en page racine) : page autonome, sans le design d'ALTAIR qui n'a pas pu se charger.
 * La référence permet de retrouver l'erreur dans le journal du serveur.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Onglet resté ouvert pendant une mise en ligne : rechargement automatique (une fois), voir src/lib/web/nouvelle-version.ts.
  const [miseAJour, setMiseAJour] = useState(() => estErreurNouvelleVersion(error));
  useEffect(() => {
    if (estErreurNouvelleVersion(error) && rechargerSiNouvelleVersion(error)) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- rechargement refusé (déjà fait il y a moins d'une minute, sessionStorage) : écran d'erreur habituel
    setMiseAJour(false);
    signalerErreur(error);
  }, [error]);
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
              : `Rien n\u2019a été perdu. Réessayez dans un instant.${error.digest ? ` Référence : ${error.digest}.` : ""}`}
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              marginTop: 12,
              height: 40,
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
