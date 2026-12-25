/**
 * Photos et documents gardés par le navigateur pour aller plus vite (C13-148) : effacés quand on quitte ALTAIR exprès, sinon
 * l'historique les rouvrait sans connexion sur un appareil partagé. Voir `api/oubli/route.ts`. Sans réseau, rien ne casse.
 */
export function oublierFichiers(): void {
  void fetch("/api/oubli", { method: "POST", keepalive: true }).catch(() => {});
}
