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
