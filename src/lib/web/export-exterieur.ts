/**
 * Un export de toutes les données part seulement d'un bouton d'ALTAIR (C13-152). Un lien posé sur un autre site ou dans un
 * e-mail ouvre la page du bouton : le fichier n'est ni préparé, ni enregistré sur l'appareil, ni inscrit au journal.
 */
const EXPORTS: Readonly<Record<string, string>> = {
  "/administration/donnees/export": "/administration/journal",
  "/administration/journal/export": "/administration/journal",
  "/administratif/controles/dossier": "/administratif/controles",
  "/clients/export": "/clients",
  "/conformite/rgpd/export": "/equipe",
  "/fournisseurs/exporter": "/fournisseurs",
  "/profil/mes-donnees": "/profil",
  "/rh/controle/dossier": "/rh/controle",
};

/** Page à ouvrir à la place de l'export demandé depuis un autre site ; `null` : la demande suit son cours. */
export function pageDeLExport(pathname: string, headers: Headers): string | null {
  if (headers.get("sec-fetch-site") !== "cross-site") return null;
  return Object.hasOwn(EXPORTS, pathname) ? EXPORTS[pathname]! : null;
}
export const EXPORTS_PROTEGES = Object.entries(EXPORTS);
