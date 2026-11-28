/** Point d'entrée Next.js au démarrage du serveur : lance le planificateur interne (envoi des rapports programmés). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production" || process.env.ALTAIR_SCHEDULER === "off") return;
  const { startScheduler } = await import("./lib/scheduler");
  startScheduler();
}
