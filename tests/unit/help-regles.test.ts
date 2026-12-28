import { describe, expect, it } from "vitest";
import { SALARIE_ANSWERS, SALARIE_GUIDES, foundText, guidesFor, searchHelp } from "@/lib/help";
import { HURT_GUIDES, NO_RETURN } from "@/lib/help/search-rules";

/** Tour 51 (chantier 17) : règles tirées du contre-audit de la v0.2210, vérifiées sur des phrases différentes des siennes. */
const guides = guidesFor({ can: () => true, open: () => true });
const slugs = (q: string) => searchHelp(q, guides).guides.map((g) => g.slug);

describe("règles de la recherche d'aide", () => {
  it.each([
    "un salarié s'est brûlé",
    "ma serveuse a glissé en salle",
    "mon second s'est entaillé la main",
    "le plongeur a eu un malaise",
    "un carton est tombé sur le pied de Lucas",
    "les pompiers ont emmené mon commis",
    "accident de vélo en allant au boulot",
    "ma pâtissière s'est brûlée au four",
  ])("« %s » : la déclaration sous 48 heures, puis le registre", (q) => {
    expect(slugs(q).slice(0, 2)).toEqual([...HURT_GUIDES]);
  });

  it("une petite blessure donne d'abord le registre, puis la déclaration", () => {
    expect(slugs("petite coupure au doigt, je la note où").slice(0, 2)).toEqual([...HURT_GUIDES].reverse());
  });

  it.each([
    "le four s'est cassé",
    "le frigo s'est coupé cette nuit",
    "le steak est brûlé",
    "la viande est tombée par terre",
    "le chef a cassé dix assiettes",
    "les pompiers passent jeudi",
    "elle a ouvert le restaurant ce matin",
    "le salarié est tombé malade",
    "un client s'est blessé en terrasse",
    "le plongeur est revenu après sa jambe cassée",
    "le plongeur fait mal la vaisselle",
    "acheter du pain en urgence",
    "la tête de veau s'est bien vendue",
    "j'ai glissé le shift de la serveuse sur mardi",
    "la facture s'est saisie à la main",
  ])("« %s » n'est pas un accident du travail", (q) => {
    expect(slugs(q)[0]).not.toBe(HURT_GUIDES[0]);
  });

  it.each([
    "un client a fait un malaise",
    "quelqu'un s'étouffe dans la salle",
    "une cliente s'est évanouie",
    "un client ne respire plus",
    "un client fait une crise cardiaque",
  ])("« %s » : le 15 d'abord, pour le gérant comme pour le salarié", (q) => {
    expect(searchHelp(q, guides).missing).toContain("le 15 ou le 112");
    expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing).toContain("le 15 ou le 112");
  });

  it.each([
    "un client de ma connaissance veut une remise",
    "personne ne vient travailler",
    "un client en crise de nerfs",
  ])("« %s » n'est pas une urgence vitale", (q) =>
    expect(searchHelp(q, guides).missing ?? "").not.toContain("le 15 ou le 112"),
  );

  it("un salarié qui se blesse lit qu'il doit prévenir son responsable", () => {
    for (const q of ["je me suis ouvert la main", "je suis tombé dans l'escalier", "la friteuse m'a brûlé"])
      expect(searchHelp(q, SALARIE_GUIDES, 8, SALARIE_ANSWERS).missing, q).toContain("Prévenez votre responsable");
  });

  it("supprimer son compte n'est ni supprimer un restaurant, ni le compte d'un client", () => {
    for (const q of ["supprimer définitivement mon compte", "clôturer le compte", "comment je supprime mon compte"])
      expect(slugs(q)[0], q).toBe("fermer-son-compte");
    expect(slugs("supprimer un compte client")[0]).toBe("effacer-les-donnees-dun-client");
    expect(slugs("supprimer le deuxième restaurant")[0]).toBe("supprimer-un-restaurant");
  });

  it("un geste sans retour ne vient pas en premier si la question ne dit pas quoi effacer", () => {
    for (const q of ["effacer définitivement", "je veux tout supprimer"])
      expect(Object.keys(NO_RETURN), q).not.toContain(slugs(q)[0]);
    for (const slug of [...Object.keys(NO_RETURN), ...HURT_GUIDES])
      expect(
        guides.some((g) => g.slug === slug),
        slug,
      ).toBe(true);
  });

  it("un appareil de la maison n'a pas de guide, celui du restaurant oui", () => {
    for (const q of ["machine à laver de la maison", "mon frigo à la maison", "la chaudière de chez nous"])
      expect(slugs(q), q).toEqual([]);
    expect(slugs("la machine à glaçons est en panne")[0]).toBe("signaler-une-panne");
  });

  /** Tour 54 : « j'ai vu une souris en réserve » montrait « Faire l'inventaire » sur le même ton que la bonne réponse. */
  it("un guide seulement voisin est proposé à part, jamais comme une réponse", () => {
    const parts = (q: string) => {
      const h = searchHelp(q, guides);
      return { sure: h.guides.slice(0, h.sure).map((g) => g.slug), also: h.guides.slice(h.sure).map((g) => g.slug) };
    };
    const mouse = parts("j'ai vu une souris en réserve");
    expect(mouse.sure).toEqual(["suivre-les-nuisibles"]);
    expect(mouse.also.length).toBeGreaterThan(0);
    expect(foundText(searchHelp("j'ai vu une souris en réserve", guides))).toBe(
      "1 guide trouvé. 2 autres sont proposés plus bas.",
    );
    // Une blessure garde ses deux guides imposés parmi les réponses.
    expect(parts("un salarié s'est brûlé").sure).toEqual(expect.arrayContaining([...HURT_GUIDES]));
    // Deux gestes qui répondent autant l'un que l'autre restent ensemble.
    expect(parts("le livreur a oublié deux cartons").sure.length).toBeGreaterThan(1);
  });

  it("questions du tour 54, jamais essayées avant", () => {
    const top = (q: string) => slugs(q).slice(0, 3);
    expect(top("où je range la facture d'un artisan")).toContain("deposer-une-facture");
    expect(top("compter la marchandise de la chambre froide")).toContain("faire-un-inventaire");
    expect(top("mon apprenti est mineur, il peut finir à quelle heure")).toContain("faire-le-planning");
    expect(top("j'ai quitté la page sans rien enregistrer")).toContain("retrouver-une-saisie-sans-reseau");
  });

  it("tour 55 : un accident nommé mène à la déclaration, fermer le compte à la fermeture", () => {
    for (const q of ["accident d'un employé", "mon plongeur a eu un accident", "un accident en salle"])
      expect(slugs(q)[0], q).toBe(HURT_GUIDES[0]);
    expect(slugs("voir le registre des accidents")[0]).toBe("imprimer-le-registre-des-accidents");
    for (const q of ["fermer le compte du restaurant", "fermer le compte", "supprimer mon profil"])
      expect(slugs(q)[0], q).toBe("fermer-son-compte");
    expect(slugs("fermer le restaurant le lundi")[0]).toBe("indiquer-les-jours-fermes");
    expect(slugs("télécharger mes données")[0]).toBe("telecharger-ses-donnees");
  });

  it("tour 55 : « En clair » n'explique un mot que s'il est écrit ou demandé", () => {
    const terms = (q: string) => searchHelp(q, guides).terms.map((t) => t.slug);
    for (const q of ["un salarié s'est brûlé", "le chèque du fournisseur est parti", "un robinet goutte"])
      expect(terms(q), q).toEqual([]);
    expect(terms("mon fournisseur a changé de rib")).toContain("iban");
    expect(terms("que veut dire franco")[0]).toBe("franco");
    expect(terms("je comprends pas le prime cost")[0]).toBe("prime-cost");
    expect(terms("marge")[0]).toBe("marge-brute");
    expect(terms("mercurial")[0]).toBe("mercuriale");
  });

  it.each([
    "j ai fermé la page sans sauver mon texte",
    "j'ai changé d'écran avant d'enregistrer",
    "tout ce que j'avais tapé est parti",
    "mon formulaire s'est vidé d'un coup",
    "j'ai oublié de sauvegarder ma fiche",
  ])("« %s » : retrouver la saisie, en premier", (q) => {
    expect(slugs(q)[0]).toBe("retrouver-un-texte-non-enregistre");
  });

  it.each([
    ["ma livraison saisie sans réseau a disparu", "retrouver-une-saisie-sans-reseau"],
    ["sauvegarder toutes mes données", "telecharger-ses-donnees"],
    ["j'ai oublié d'enregistrer une livraison", "recevoir-une-livraison"],
    ["la page est blanche", "comprendre-un-message-derreur"],
  ])("« %s » garde son propre guide", (q, slug) => {
    expect(slugs(q)[0]).toBe(slug);
  });

  it.each([
    ["prélèvement urssaf", "gerer-son-abonnement"],
    ["le client veut payer par virement", "regler-une-facture-altair"],
    ["la facture du poissonnier est à payer", "regler-une-facture-altair"],
  ])("« %s » ne parle pas de l'abonnement à ALTAIR", (q, slug) => {
    expect(slugs(q)[0]).not.toBe(slug);
  });

  it.each([
    ["on m'a coupé l'accès au logiciel, je dois payer", "regler-une-facture-altair"],
    ["je ne veux plus être abonné à altair", "gerer-son-abonnement"],
    ["mes jours gratuits se terminent quand", "voir-le-prix-daltair"],
  ])("« %s » : le bon guide de l'abonnement", (q, slug) => {
    expect(slugs(q)[0]).toBe(slug);
  });
});
