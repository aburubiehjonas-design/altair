/** Une fiche : son adresse contient un identifiant. */
const FICHE = /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}(\/|$)/i;
const LONGUEUR = 60;

/**
 * Nom de la fiche dans l'onglet du navigateur (C11-158) : quatorze salariés ouverts donnaient quatorze onglets « Fiche salarié »,
 * de même dans l'historique. Le nom vient du titre affiché (`h1`), ou de `data-titre-onglet` quand la page en veut un autre
 * (numéro d'un bon à imprimer : c'est aussi le nom proposé au PDF). Rien n'est demandé au serveur.
 */
export function nommeurOnglet() {
  let pose = { base: "", complet: "" };
  return (chemin: string, page: ParentNode = document): void => {
    // Next ne réécrit pas un titre identique d'une fiche à l'autre : le titre de départ est gardé de côté.
    const base = pose.complet && document.title === pose.complet ? pose.base : document.title;
    const titre = page.querySelector<HTMLElement>("main [data-titre-onglet], main h1");
    const nom = (titre?.dataset.titreOnglet || titre?.textContent || "").replace(/\s+/g, " ").trim();
    const court = nom.length > LONGUEUR ? `${nom.slice(0, LONGUEUR - 1).trimEnd()}…` : nom;
    // « Bon de commande BC-12 » remplace « Bon de commande », au lieu de le répéter.
    const [genre = "", ...suite] = base.split(" · ");
    const reste = nom.includes(genre) ? suite : [genre, ...suite];
    const complet = FICHE.test(chemin) && nom && !base.includes(nom) ? [court, ...reste].join(" · ") : base;
    pose = { base, complet };
    if (document.title !== complet) document.title = complet;
  };
}
