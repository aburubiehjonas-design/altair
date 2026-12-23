/**
 * Envoi d'une erreur d'écran à ALTAIR (`/api/mesures`), qui la range (30 jours) et la transmet masquée à Sentry (v0.818.1).
 * Utilisé par la mesure des écrans (erreurs non attrapées) et par les écrans d'erreur, que React attrape avant le navigateur.
 */
const MAX_PAR_PAGE = 5;
let envoyees = 0;
const vues = new WeakSet<object>();

export function signalerErreur(e: unknown, suffixe = "", prefixe = ""): void {
  if (typeof window === "undefined" || envoyees >= MAX_PAR_PAGE) return;
  if (e && typeof e === "object") {
    if (vues.has(e)) return;
    vues.add(e);
  }
  // Panne du serveur (référence « digest ») : déjà signalée par le serveur, avec sa vraie cause.
  if (e instanceof Error && "digest" in e && e.digest) return;
  envoyees++;
  const err = e instanceof Error ? e : null;
  const texte = err ? `${err.name}: ${err.message}` : String(e || "Erreur");
  const body = JSON.stringify([
    {
      metric: "error",
      path: location.pathname.slice(0, 400),
      message: `${prefixe}${texte}${suffixe}`.slice(0, 500),
      name: err?.name.slice(0, 80) ?? null,
      stack: err?.stack?.slice(0, 4000) ?? null,
    },
  ]);
  try {
    if (!navigator.sendBeacon?.("/api/mesures", new Blob([body], { type: "application/json" })))
      void fetch("/api/mesures", {
        method: "POST",
        body,
        keepalive: true,
        headers: { "Content-Type": "application/json" },
      }).catch(() => undefined);
  } catch {
    /* erreur non transmise : sans conséquence pour la personne */
  }
}
