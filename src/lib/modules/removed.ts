/**
 * Modules retirés du code (v0.747, demande du porteur du 21/12/2026 : « enlève même ») : ils étaient masqués pour tous
 * depuis le 05/12/2026. Leurs pages n'existent plus ; une copie complète reste sur la branche
 * `archive/modules-masques-v0705`. Les données en base sont gardées (aucune table supprimée).
 * Les anciennes adresses (favoris, liens des Nouveautés) ouvrent l'accueil (`next.config.ts`) et ne sont jamais
 * proposées dans un menu (`pathHidden`). Sans import : lu aussi par `next.config.ts`.
 */
export const REMOVED_PATHS: readonly string[] = [
  "/alertes",
  "/automatisations",
  "/boite-mail",
  "/commercial",
  "/configuration",
  "/conformite",
  "/devis",
  "/documents",
  "/equipe/competences",
  "/equipe/entretiens",
  "/equipe/formations",
  "/equipe/integration",
  "/equipe/recrutement",
  "/groupe",
  "/intelligence",
  "/investissements",
  "/maintenance",
  "/menus/engineering",
  "/pointeuse/telephone",
  "/rapports",
  "/reservations",
  "/salle",
  "/service",
  "/studio",
  "/tableau-de-bord",
  "/taches",
  "/ventes/challenges",
  "/connect/oauth/gmail",
];

/** Adresses gardées sous un module retiré, parce qu'un module visible s'en sert. */
export const KEPT_UNDER_REMOVED: Readonly<Record<string, readonly string[]>> = {
  // Export RGPD d'un salarié (fiche salarié, RH).
  "/conformite": ["rgpd/export"],
  // Logo et photos des visuels, repris par la carte d'avis et les images des réseaux sociaux (Marketing).
  "/studio": ["logo", "photo"],
  // Pannes : signaler, suivre, photo et pièces, ouvertes depuis Administratif › Pannes et entretien (audit 360°).
  "/maintenance": ["panne", "pannes", "photo", "document"],
};

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Le chemin appartient-il à un module retiré (hors adresses gardées) ? */
export function pathRemoved(path: string): boolean {
  const p = REMOVED_PATHS.find((r) => under(path, r));
  if (!p) return false;
  return !(KEPT_UNDER_REMOVED[p] ?? []).some((k) => under(path, `${p}/${k}`));
}

/** Redirections des anciennes adresses vers l'accueil (format `redirects()` de Next). */
export function removedRedirects(destination: string) {
  return REMOVED_PATHS.flatMap((p) => {
    const kept = KEPT_UNDER_REMOVED[p];
    const rest = kept ? `${p}/:path((?!(?:${kept.join("|")})(?:/|$)).*)` : `${p}/:path*`;
    return [
      { source: p, destination, permanent: false },
      { source: rest, destination, permanent: false },
    ];
  });
}
