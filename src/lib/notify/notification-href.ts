/** Lien ouvert en touchant une notification de l'application (v0.414) : page interne seulement, jamais une autre adresse. */
export function safeNotificationHref(href: unknown): string | null {
  return typeof href === "string" &&
    href.startsWith("/") &&
    !href.startsWith("//") &&
    !href.includes("\\") &&
    // Tabulation ou retour à la ligne : le navigateur les efface, « /\t/site.example » deviendrait « //site.example ».
    !/[\u0000-\u001f\u007f]/.test(href) &&
    href.length <= 500
    ? href
    : null;
}

/** Lien d'une notification reçue sur un appareil rattaché à plusieurs sociétés : ouvre d'abord la bonne société (K-901). */
export function companyHref(organizationId: string, href: string | null): string {
  const q = new URLSearchParams({ societe: organizationId, vers: href ?? "/notifications" });
  return `/api/notifications/ouvrir?${q}`;
}

/** Page demandée par ce lien, écrite pour un en-tête de redirection ; une adresse refusée ouvre la liste des notifications. */
export function openTarget(raw: string | null): string {
  const href = safeNotificationHref(raw);
  if (!href) return "/notifications";
  const u = new URL(href, "https://altair.invalid");
  // Contrôlée de nouveau une fois mise en forme : « /.//site.example » devient « //site.example ».
  const to = safeNotificationHref(u.pathname + u.search + u.hash);
  return u.host === "altair.invalid" && to && !/^\/api(\/|$)/.test(u.pathname) ? to : "/notifications";
}
