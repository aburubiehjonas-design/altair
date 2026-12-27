/**
 * Lance `suite` une fois l'image en cours dessinée ; renvoie de quoi l'annuler. Lancée tout de suite, la suite d'une longue
 * page serait dessinée avec son haut, et le haut arriverait plus tard (audit 360°, chantier 10, tours 17 et 58).
 */
export function apresImage(suite: () => void): () => void {
  let t = 0;
  const image = requestAnimationFrame(() => {
    t = window.setTimeout(lance);
  });
  // Onglet en arrière-plan : aucune image n'est dessinée, le contenu ne doit pas attendre.
  const secours = window.setTimeout(lance, 1000);
  const annule = () => {
    cancelAnimationFrame(image);
    window.clearTimeout(t);
    window.clearTimeout(secours);
  };
  function lance() {
    annule();
    suite();
  }
  return annule;
}
