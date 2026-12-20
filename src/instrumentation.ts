/** Point d'entrée Next.js au démarrage du serveur : journal en lignes JSON, puis planificateur interne (rapports programmés…). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "production") {
    const { installStructuredConsole } = await import("./lib/log");
    installStructuredConsole();
  }
  // ALTAÏR PDF : fichiers temporaires effacés toutes les 5 minutes, dans ce conteneur (v0.677).
  const { startPdfJanitor } = await import("./lib/pdf-engine/janitor");
  startPdfJanitor();
  // Planificateur ici, ou dans le conteneur « worker » (ARC-25), ou coupé : src/lib/scheduler-placement.ts.
  const { schedulerPlacement } = await import("./lib/scheduler-placement");
  if (schedulerPlacement() !== "ici") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
