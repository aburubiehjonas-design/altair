/** Point d'entrée Next.js au démarrage du serveur : journal en lignes JSON, puis planificateur interne (rapports programmés…). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "production") {
    const { installStructuredConsole } = await import("./lib/log");
    installStructuredConsole();
  }
  if (process.env.NODE_ENV !== "production" || process.env.ALTAIR_SCHEDULER === "off") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
