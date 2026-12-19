/** Point d'entrée Next.js au démarrage du serveur : journal en lignes JSON, puis planificateur interne (rapports programmés…). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "production") {
    const { installStructuredConsole } = await import("./lib/log");
    installStructuredConsole();
  }
  // Planificateur ici, ou dans le conteneur « worker » (ARC-25), ou coupé : src/lib/scheduler-placement.ts.
  const { schedulerPlacement } = await import("./lib/scheduler-placement");
  if (schedulerPlacement() !== "ici") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
