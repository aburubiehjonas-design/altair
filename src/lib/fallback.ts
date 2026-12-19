/**
 * Repli journalisé (audit d'architecture ARC-11, v0.620) : remplace `.catch(() => null)`, qui avalait l'échec sans trace.
 * La page garde le même repli (« Donnée manquante », liste vide…), mais l'échec laisse une ligne `[scope]` dans le
 * journal du serveur (ou la console du navigateur). Sans dépendance Node : utilisable côté serveur et côté navigateur.
 *
 *   await pennylaneSuppliers(ctx, est).catch(logged("factures", null))
 *
 * Restent silencieux, volontairement : les nettoyages (fermer un flux, un PDF, un fichier temporaire), la lecture d'un
 * corps JSON facultatif et les gestes du navigateur refusés par l'utilisateur (plein écran, son, veille).
 */
export function logged<F>(scope: string, fallback: F): (error: unknown) => F {
  return (error) => {
    console.warn(`[${scope}] échec remplacé par une valeur de repli`, error);
    return fallback;
  };
}
