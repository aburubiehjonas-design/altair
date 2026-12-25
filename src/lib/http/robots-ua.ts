/**
 * Visite d'un robot (moteur de recherche, aperçu de lien d'une messagerie ou d'un réseau, vérification de lien) d'après son
 * nom de navigateur (« CUBOT » est une marque de téléphone, pas un robot). Sert seulement à ne pas compter ces visites comme des clics de clients (C21-130), jamais à refuser l'accès.
 */
const ROBOT =
  /(?<!cu)bot\b|crawler|spider|slurp|facebookexternalhit|facebookcatalog|meta-external|whatsapp\/|telegrambot|skypeuripreview|google-inspectiontool|googleother|google-safety|mediapartners-google|headlesschrome|lighthouse|curl\/|wget\/|python-requests|go-http-client|okhttp\/|node-fetch|axios\//i;

/** Vrai pour un robot, un aperçu de lien ou une visite sans nom de navigateur. */
export const isRobotVisit = (userAgent: string | null | undefined): boolean =>
  !userAgent?.trim() || ROBOT.test(userAgent);
