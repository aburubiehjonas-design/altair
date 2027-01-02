import { describe, expect, it } from "vitest";
import { enClair } from "@/lib/ialtair/cuisine-dictee";
import { produitEtiquete, registreDemande } from "@/lib/ialtair/registres";
import { normaliser } from "@/lib/ialtair/texte";

const clair = (q: string) => enClair(normaliser(q), q.includes("?"));

describe("IA.LTAIR : questions dictées ou mal tapées en cuisine (tour 139)", () => {
  it.each([
    ["kel produit je doi jeté", "entames"],
    ["ya quoi a jeter", "entames"],
    ["montre moi les truc perimé", "entames"],
    ["combien decart", "ecarts"],
    ["les ecarts a faire", "ecarts"],
    ["kesskil reste a netoyer", "nettoyage"],
    ["refroidisement en cours", "refroidissements"],
    ["la livraison de ce matin etait conforme", "refusees"],
    ["le labo passe quand", "analyses"],
    ["étiquettes d'hier", "etiquettes"],
  ])("%s", (q, registre) => {
    const c = clair(q)!;
    expect(registreDemande(c), c).toBe(registre);
    expect(enClair(c, true)).toBeNull();
  });
  it.each(["dlc creme", "la crème est bonne jusqu'à quand", "quand on a décongelé la crème"])(
    "le produit nommé : %s",
    (q) => expect(produitEtiquete(clair(q)!)?.nom).toBe("creme"),
  );
  it("un rappel : la question lit le registre, la nouvelle garde sa consigne", () => {
    expect(clair("le lot L-T33 est rappelé ?")).toBe("quels lots sont rappeles");
    expect(clair("y a un rappel sur la crème ?")).toBe("quels lots sont rappeles");
    expect(clair("le lot L-T33 est rappelé")).toBeNull();
    expect(clair("y a un rappel sur la crème")).toBeNull();
  });
  // « Secondaire » n'est pas un produit : la définition, et non une étiquette cherchée (C01-648).
  it("dlc secondaire", () => {
    expect(clair("dlc secondaire")).toBe("c est quoi la dlc secondaire");
    expect(produitEtiquete(clair("dlc secondaire")!)).toBeNull();
  });
  it.each([
    "dlc dépassée",
    "Quel est mon CA hier ?",
    "combien fait le midi",
    "il reste quoi en stock",
    "combien de clients hier",
  ])("ne touche pas : %s", (q) => expect(clair(q)).toBeNull());
  it.each([
    ["Quels rappels sont en cours ?", "quels lots sont rappeles"],
    ["Combien de rappels ce mois-ci ?", "quels lots sont rappeles"],
    ["Des rappels à Café Démo ?", "quels lots sont rappeles a cafe demo"],
    ["Le contrôle officiel c'était quand ?", "quel est notre niveau alim confiance"],
    ["Est-ce que les pièges ont été vérifiés ?", "les nuisibles"],
    ["Combien de personnes sont formées ?", "qui est forme a l hygiene"],
    ["Combien de contrôles il reste ?", "que reste t il a faire en haccp aujourd hui"],
    ["Le HACCP d'hier est complet ?", "on a oublie des controles hier"],
    ["Qu'est-ce qui n'a pas été fait hier ?", "on a oublie des controles hier"],
    ["À quelle heure on a fait les relevés hier ?", "les releves de temperature de hier"],
    ["Combien de fois la hotte a été nettoyée ce mois-ci ?", "quand la hotte a ete nettoyee"],
    ["Quel jour on nettoie les frigos ?", "a quelle frequence nettoyer les frigos"],
    ["Qu'est-ce que je dois nettoyer ce soir ?", "quels nettoyages restent a faire"],
    ["Quelle zone est en retard ?", "quels nettoyages restent a faire"],
    ["Le nettoyage de la semaine dernière est complet ?", "on a oublie des nettoyages la semaine derniere"],
    ["La sonde du congélateur marche ?", "les sondes marchent"],
    ["Quelle est la pile de la sonde ?", "les sondes marchent"],
    ["Il y a des alertes froid ?", "quel frigo a eu le plus de releves hors limites"],
    ["Combien de relevés non conformes ce mois-ci ?", "quel frigo a eu le plus de releves hors limites ce mois ci"],
    ["Livraisons refusées à cause de la température ?", "quelles livraisons ont ete refusees"],
    ["Quelles sondes sont en panne ?", "les sondes marchent"],
    ["On est en règle en hygiène ?", "on est pret pour un controle"],
    ["Qu'est-ce qui a été contrôlé ce matin ?", "combien de controles ce matin"],
    ["Qui a relevé le frigo hier ?", "qui a releve les temperatures hier"],
    ["Télécharger le dossier HACCP", "ou est le dossier haccp"],
    ["Quelles analyses étaient mauvaises ?", "les dernieres analyses conformes"],
    ["Qui a fermé l'écart ?", "les ecarts clos"],
    ["Quand on a clos les écarts hier ?", "les ecarts clos hier"],
    ["Quelle sonde est tombée en panne cette semaine ?", "les sondes marchent"],
    ["Combien de pannes de froid ce mois-ci ?", "combien de temps a dure la panne de froid ce mois ci"],
    ["On a eu combien d'écarts ce mois-ci par rapport au mois dernier ?", "combien d ecarts par mois"],
    ["Résume-moi l'hygiène de la semaine", "bilan haccp de la semaine"],
    ["Quel fournisseur livre trop chaud ?", "quelles livraisons ont ete refusees"],
    ["Combien de relevés en retard hier ?", "on a oublie les releves hier"],
    ["Quel poste est le plus souvent oublié au nettoyage ?", "on a oublie des nettoyages ce mois ci"],
    ["Quel frigo chauffe le plus ?", "quel frigo a eu le plus de releves hors limites"],
    ["La sonde de cuisson est étalonnée ?", "quels thermometres sont a verifier"],
    ["On a jeté combien de kilos cette semaine ?", "qu est ce qu on a jete cette semaine"],
    ["Montre les photos d'étiquettes d'hier", "les etiquettes faites hier"],
    ["Quand est-ce qu'il faut refaire le PMS ?", "le pms est a jour"],
    ["Quand refaire le PMS ?", "le pms est a jour"],
    ["Le PMS est à refaire quand ?", "le pms est a jour"],
    ["Qu'est-ce qui est en cours de décongélation ?", "quels produits decongelent"],
    ["Qui a fait la plonge hier ?", "qui a nettoye la plonge hier"],
    ["Quels plats refroidissent trop lentement ?", "quels refroidissements ont ete rates"],
    ["Le contrôle de l'hygiène c'est quand ?", "le controle d hygiene c est quand"],
    ["Combien de lots de saumon ?", "quels lots de saumon a t on recus"],
    ["On a fait la réception ce matin ?", "combien de receptions controlees ce matin"],
    ["Les produits à consommer demain", "quels produits periment demain"],
    ["Quels produits à consommer rapidement ?", "quels produits periment"],
    ["Quelle température pour la soupe au service ?", "a quelle temperature servir un plat chaud"],
    ["Les huiles usagées sont collectées quand ?", "que faire des huiles usagees"],
    ["Est-ce que j'ai le droit de resservir le pain ?", "on peut resservir le pain des tables"],
    ["On a refroidi combien de plats cette semaine ?", "les refroidissements cette semaine"],
    ["Combien de plats on a refroidis hier ?", "les refroidissements hier"],
    ["La cellule marche bien ?", "les refroidissements"],
    ["Est-ce qu'on a des nuisibles en ce moment ?", "les nuisibles"],
    ["Le dossier pour le contrôleur il est où ?", "ou est le dossier haccp"],
    ["Combien de non-conformités à la livraison ?", "quelles livraisons ont ete refusees"],
    ["Montre les écarts fermés cette semaine", "les ecarts clos cette semaine"],
    ["On est contrôlé demain, qu'est-ce qui manque ?", "on est pret pour un controle"],
    ["Quelles tâches de nettoyage pour ce soir ?", "quels nettoyages restent a faire"],
    ["Température minimale du congélateur hier", "temperature la plus basse du congelateur hier"],
    ["Les tâches de ménage ce soir", "quels nettoyages restent a faire"],
    ["Qui est de nettoyage ce soir ?", "quels nettoyages restent a faire"],
    ["Quand a-t-on contrôlé les livraisons la dernière fois ?", "les dernieres receptions"],
    ["Le poisson de ce matin était frais ?", "les dernieres receptions de poisson"],
    ["Quels plats on a contrôlés à midi ?", "les controles de plats d aujourd hui"],
    ["Il me faut l'historique des températures de novembre", "les releves de temperature de novembre"],
    ["Quelle est la température la plus haute du frigo ce mois-ci ?", "temperature la plus haute du frigo ce mois ci"],
    ["Quel lot de steak haché j'ai utilisé hier ?", "quels lots de steak hache a t on recus"],
    ["La friteuse a été dégraissée quand ?", "quand la friteuse a ete nettoyee"],
    ["Quelle action corrective pour un frigo à 8 degrés ?", "mon frigo est a 8 degres"],
    ["j ai utilise le meme couteau pour le poulet et la salade", "la viande crue a touche la salade"],
    ["combien de temps en liaison chaude", "a quelle temperature garder un plat chaud"],
    ["quelle date je mets sur la sauce maison", "combien de temps se garde une sauce maison"],
    ["montre moi les ecarts de la semaine derniere", "combien d ecarts la semaine derniere"],
    ["la derniere analyse de l eau", "les dernieres analyses"],
    ["la prochaine analyse de l eau", "quand est la prochaine analyse"],
    ["qui doit faire les releves", "combien de releves par jour"],
    ["j ai coupe le pain avec le couteau du poulet", "la viande crue a touche la salade"],
    ["le tiramisu maison ca se garde", "combien de temps se garde une tiramisu maison"],
    ["on peut garder la vinaigrette", "combien de temps se garde une vinaigrette maison"],
    ["le riz cuit d hier", "on peut servir le riz d hier"],
    ["qui a nettoye la plonge", "quand on a nettoye les plonge"],
    ["quelles temperatures ont ete oubliees cette semaine", "on a oublie les releves cette semaine"],
    ["la sonde affiche n importe quoi", "la sonde est fausse"],
    ["est ce que tout est fait pour ce soir", "que reste t il a faire en haccp aujourd hui"],
    ["on a fait les vitres quand", "quand on a nettoye les vitres"],
    ["quand nettoyer la terrasse", "a quelle frequence nettoyer les terrasse"],
    ["nettoyage des sols a quelle frequence", "a quelle frequence nettoyer les sols"],
    ["le ballon d eau chaude est perce", "le ballon d eau chaude fuit"],
    // Tour 138 (C01-526)
    ["les œufs au frigo ou pas ?", "ranger les oeufs"],
    ["comment on range le frigo", "ou ranger la viande dans le frigo"],
    ["la traçabilité de la viande bovine", "origine de la viande sur la carte"],
    ["combien de temps après ouverture pour la crème", "combien de temps se garde creme ouvert"],
    // Tour 136 (C01-520)
    ["Quelle est ma note d'hygiène ?", "quel est notre niveau alim confiance"],
    ["la note HACCP", "on est pret pour un controle"],
    ["la dernière livraison refusée", "quelles livraisons ont ete refusees"],
    ["le nombre d'écarts par frigo", "quel frigo a eu le plus de releves hors limites"],
    ["quel jour on a le plus d'oublis", "quels jours on a oublie les releves"],
    ["qui a signé le PMS", "le pms est il valide"],
    ["qui a accès au HACCP", "qui a acces a altair"],
    ["la crème vient de quel fournisseur", "quel fournisseur a livre la creme"],
    ["on a perdu le carnet de nettoyage", "ou est le dossier haccp"],
    ["le carnet de nettoyage", "les nettoyages des 7 derniers jours"],
    ["combien de congélateurs", "on a combien de congelateurs"],
    ["on a combien de sondes", "combien de sondes sont muettes"],
    ["le registre de nettoyage", "les nettoyages des 7 derniers jours"],
    ["plan de nettoyage", "quels nettoyages restent a faire"],
    ["combien d huile on a change ce mois ci", "combien de fois on a change l huile ce mois ci"],
    ["j ai pas de sonde", "le thermometre est faux"],
    ["ou je note les temperatures", "comment noter une temperature"],
    ["quand est ce qu on a eu un controle pour la derniere fois", "quel est notre niveau alim confiance"],
    ["il manque quoi dans le dossier", "on est pret pour un controle"],
    ["combien d etiquettes aujourd hui", "les etiquettes faites aujourd hui"],
    ["on a des allergenes dans le menu", "la liste des allergenes"],
  ])("tours 119 à 134 (C01-458 à C01-516) : %s", (q, attendu) => {
    expect(clair(q)).toBe(attendu);
    // Une question réécrite n'est jamais réécrite encore : sinon la réponse tournerait en rond.
    expect(enClair(attendu, true)).toBeNull();
  });
  it.each([
    "Des rappels à faire aux clients ?",
    "Combien de lots de saumon rappelés ?",
    "Combien de personnes ce soir ?",
    "Le contrôle Urssaf c'est quand ?",
  ])("ne touche pas : %s", (q) => expect(clair(q)).toBeNull());
  it.each(["aujourd'hui", "ce matin", "ce midi", "ce soir", "hier"])(
    "combien de relevés %s : les températures, jamais les tâches du jour (C01-449)",
    (jour) => {
      const attendu = `les releves de temperature de ${normaliser(jour)}`;
      expect(clair(`Combien de relevés de température ${jour} ?`)).toBe(attendu);
      expect(clair(`Combien de relevés ${jour} ?`)).toBe(attendu);
      expect(enClair(attendu, true)).toBeNull();
    },
  );
  it("des plats mal refroidis : les refroidissements, pas la rentabilité des plats", () => {
    expect(clair("Quels plats ont été mal refroidis ?")).toBe("quels refroidissements ont ete rates");
    expect(clair("Quels plats n'ont pas été bien refroidis hier ?")).toBe("quels refroidissements ont ete rates hier");
  });
  it("les contrôles de plats, sans prendre les règles", () => {
    expect(registreDemande(normaliser("les contrôles de plats d'aujourd'hui"))).toBe("plats");
    expect(registreDemande(normaliser("quelle température pour une remise en température"))).toBeNull();
    expect(registreDemande(normaliser("combien de temps pour une remise en température"))).toBeNull();
  });
});
