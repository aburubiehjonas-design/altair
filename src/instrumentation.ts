import type { Instrumentation } from "next";

/** Point d'entrée Next.js au démarrage du serveur : journal en lignes JSON, puis planificateur interne (rapports programmés…). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { installerRefusEnFrancais } = await import("./lib/format/refus-saisie");
  installerRefusEnFrancais();
  if (process.env.NODE_ENV === "production") {
    const { installStructuredConsole } = await import("./lib/log");
    const { signalerErreurJournal, sentryActif } = await import("./lib/monitoring/sentry");
    installStructuredConsole(sentryActif() ? signalerErreurJournal : undefined);
  }
  // ALTAÏR PDF : fichiers temporaires effacés toutes les 5 minutes, dans ce conteneur (v0.681).
  const { startPdfJanitor } = await import("./lib/pdf-engine/janitor");
  startPdfJanitor();
  // Plusieurs serveurs sur la même base (ALTAIR_PLUSIEURS_SERVEURS=on) : les copies se préviennent par PostgreSQL.
  const { demarrerRelais } = await import("./lib/cache/relais-serveurs");
  await demarrerRelais();
  // Planificateur ici, ou dans le conteneur « worker » (ARC-25), ou coupé : src/lib/scheduler-placement.ts.
  const { schedulerPlacement } = await import("./lib/scheduler-placement");
  if (schedulerPlacement() !== "ici") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}

/** Panne d'une page, d'une action ou d'une route : transmise à Sentry sans la requête (ni adresse, ni cookie, ni contenu). */
export const onRequestError: Instrumentation.onRequestError = async (erreur, requete, contexte) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { signalerPanneServeur } = await import("./lib/monitoring/sentry");
  const ua = requete.headers["user-agent"];
  signalerPanneServeur(erreur, {
    ecran: contexte.routePath,
    action: `${requete.method} ${contexte.routeType}`,
    userAgent: Array.isArray(ua) ? ua[0] : ua,
  });
};
