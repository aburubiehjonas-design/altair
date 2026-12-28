/**
 * Un essai qui écrit des dates en toutes lettres (« livraison le 12 mars 2027 ») devient rouge tout seul le jour où cette
 * date passe, et bloque alors toutes les mises en ligne (C12-317). `aLaDate` recule l'horloge de JavaScript pour ce fichier :
 * il tourne pour toujours comme le jour où il a été écrit. Le temps continue d'avancer, les délais restent justes.
 * L'horloge de PostgreSQL ne change pas : `now()` dans une requête reste la vraie date.
 * À appeler juste après les imports, ou au début d'un seul essai : `onTestFinished(aLaDate("…"))` rend alors la vraie heure. Pour vérifier toute la suite : `scripts/essais-dans-le-futur.sh`.
 */
export function aLaDate(iso: string): () => void {
  const Vraie = globalThis.Date;
  const decalage = Vraie.parse(iso) - Vraie.now();
  if (Number.isNaN(decalage)) throw new Error(`Date illisible : ${iso}`);
  const maintenant = () => Vraie.now() + decalage;
  globalThis.Date = new Proxy(Vraie, {
    construct: (cible, args: unknown[], nouvelle) =>
      Reflect.construct(cible, args.length ? args : [maintenant()], nouvelle) as Date,
    apply: () => new Vraie(maintenant()).toString(),
    get: (cible, nom, recu) => (nom === "now" ? maintenant : (Reflect.get(cible, nom, recu) as unknown)),
  });
  return () => void (globalThis.Date = Vraie);
}
