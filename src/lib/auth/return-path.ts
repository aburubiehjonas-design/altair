/**
 * Page de retour après connexion (v0.224) : l'icône d'un module (HACCP, Achats…) ouvre sa page ; si la session a
 * expiré, la connexion ramène sur cette page plutôt que sur l'accueil. Seul un chemin interne simple est accepté
 * (jamais une autre adresse : pas de « // », de « \ », de schéma ni de caractère de contrôle). Règle pure.
 */
const MAX = 200;
/** Pages où un retour n'a pas de sens (boucle ou écran de connexion). */
const EXCLUDED = ["/login", "/inscription", "/mot-de-passe-oublie", "/reinitialiser", "/tablette", "/api"];

export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length < 2 || raw.length > MAX) return null;
  if (!/^\/[A-Za-z0-9\-_/.]*$/.test(raw) || raw.startsWith("//") || raw.includes("..")) return null;
  if (EXCLUDED.some((p) => raw === p || raw.startsWith(`${p}/`))) return null;
  return raw;
}

/** Adresse de connexion qui ramène ensuite à `path` (connexion simple si le chemin n'est pas acceptable). */
export function loginUrlFor(path: string): string {
  const back = safeReturnPath(path);
  return back ? `/login?suite=${encodeURIComponent(back)}` : "/login";
}

/**
 * Page affichée après la déconnexion (v0.309). Dans le navigateur : la page d'accueil publique du site (« / », qui
 * montre le site vitrine à un visiteur sans session). Dans une application installée (icône HACCP, Achats…) : sa
 * propre page de connexion, qui ramène ensuite au module. L'espace salarié « Mon planning » garde toujours sa
 * connexion (les salariés n'ont rien à faire sur le site vitrine). Règle pure.
 */
export function logoutDestination(moduleStartUrl: string | null, installedApp: boolean): string {
  if (moduleStartUrl === "/mon-planning") return loginUrlFor(moduleStartUrl);
  if (!installedApp) return "/";
  return moduleStartUrl ? loginUrlFor(moduleStartUrl) : "/login";
}
