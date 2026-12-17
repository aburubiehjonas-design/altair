"use client";

/**
 * Dernier filet (erreur dans la mise en page racine) : page autonome, sans le design d'ALTAIR qui n'a pas pu se charger.
 * La référence permet de retrouver l'erreur dans le journal du serveur.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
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
          <h1 style={{ fontSize: 22 }}>ALTAIR est momentanément indisponible</h1>
          <p style={{ color: "#6b6466" }}>
            Rien n&apos;a été perdu. Réessayez dans un instant.{error.digest ? ` Référence : ${error.digest}.` : ""}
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
