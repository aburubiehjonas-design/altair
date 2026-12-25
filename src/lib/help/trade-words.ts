/**
 * Vocabulaire du restaurant (tour 45) : « courgette », « pizzaiolo » ou « percolateur » ne sont dans aucun guide, mais
 * chacun parle d'un produit, d'un salarié ou d'un appareil. La recherche les lit comme ce mot-là. Un mot qui est déjà
 * dans un guide garde son sens (« huile », « hotte »).
 */
export const TRADE_WORDS: Record<string, string> = {
  salarié:
    "employé employée serveur serveuse cheffe cuisto extra runner cuisinier cuisinière plongeur plongeuse barman barmaid commis chef équipier équipière personnel saisonnier saisonnière apprenti apprentie stagiaire alternant alternante intérimaire étudiant étudiante pizzaiolo sommelier sommelière pâtissier pâtissière réceptionniste réceptionnistes hôte hôtesse vestiaire voiturier aide-cuisinier sous-chef saucier grillardin écailler boulangère crêpier crêpière limonadier caissier caissière recrue embauché embauchée polyvalent polyvalente",
  fournisseur:
    "grossiste metro transgourmet pomona sysco brake promocash boucher poissonnier boulanger primeur maraîcher brasseur producteur fromager caviste charcutier volailler mareyeur torréfacteur épicier brasserie éleveur vigneron distributeur",
  marchandise:
    "tomate salade fromage beurre lait œuf farine huître soda bouteille cagette poisson viande légume fruit boisson vin bière pain café épicerie carotte courgette aubergine poivron oignon échalote ail pomme patate champignon épinard haricot petit-pois lentille chou brocoli navet poireau céleri betterave radis concombre avocat artichaut asperge fenouil potiron courge citrouille maïs persil basilic coriandre menthe ciboulette thym romarin citron orange banane fraise framboise cerise poire pêche abricot melon pastèque raisin mangue ananas kiwi figue bœuf veau porc agneau canard poulet volaille dinde lapin steak entrecôte bavette magret jambon saucisse chorizo lard bacon boudin saumon cabillaud thon bar daurade sole truite sardine maquereau moule crevette gambas homard langoustine crabe calamar poulpe coquille crème yaourt mozzarella parmesan gruyère emmental camembert roquefort chèvre burrata riz pâtes semoule sucre sel poivre vinaigre moutarde ketchup mayonnaise chocolat vanille miel confiture levure biscuit baguette brioche croissant glace sorbet champagne rosé whisky vodka gin rhum pastis sirop limonade jus thé infusion cola serviette nappe gobelet paille barquette sopalin",
  plat: "tartare burger pizza risotto tiramisu lasagne quiche soupe velouté ragoût bolognaise carbonara couscous paella blanquette bourguignon cassoulet choucroute raclette fondue omelette crêpe galette gaufre sandwich wrap tacos kebab sushi maki ramen curry gratin purée frite dessert entrée tarte gâteau mousse mojito spritz cocktail smoothie milkshake formule",
  matériel:
    "percolateur friteuse lave-vaisselle lave-verres plonge machine glaçons micro-ondes piano plancha gril salamandre bain-marie robot mixeur trancheuse batteur cellule tireuse congélateur chaudière climatisation chauffage évier robinet chambre vitrine compresseur ventilation pétrin laminoir toaster grille-pain cafetière",
};

/**
 * Synonymes de tous les jours (tour 48) : le mot des guides, puis ce que les gens écrivent. Seulement des mots qui veulent
 * dire la même chose au restaurant, et que les guides n'emploient pas : un mot à deux sens (« note », « service ») ou déjà
 * dans plusieurs guides (« réserver ») y perdrait son sens.
 */
export const EVERYDAY_WORDS: Record<string, string> = {
  avertissement: "blâme recadrer réprimande réprimander disciplinaire insolent insolente insubordination sermonner",
  embauche: "recrutement engager embaucher",
  salaire: "rémunération rémunérer rémunéré rémunérée brut appointements",
  acompte: "avancer",
  planning: "roulement plage calendrier",
  congé: "rtt",
  trésorerie: "économies liquidités solvable",
  bénéfice: "bénéficiaire déficit déficitaire rentabiliser",
  loyer: "bailleur",
  assurance: "assureur",
  caisse: "tiroir-caisse encaissement encaisser encaissé",
  connexion: "synchroniser synchronise synchronisation transmet connecteur",
  fidélité: "fidéliser parrainage",
  avis: "tripadvisor mécontente insatisfait insatisfaite",
  google: "maps",
  remise: "rabais ristourne",
  nettoyage: "récurer lessiver désinfecter désinfection astiquer balayer balai dégraisser serpillière javel",
  température: "thermostat",
  frigo: "réfrigérateur réfrigéré réfrigérée frigidaire cave",
  panne: "hs défectueux défectueuse balance dysfonctionnement dépanner dépannage dépanneur réparateur",
  nuisible: "blatte rongeur punaise mite termite pigeon",
  allergène: "intolérant intolérante intolérance cœliaque arachide",
  livraison: "palette transporteur camionnette",
  refroidissement: "surgeler surgélation",
  étiquette: "autocollant étiqueteuse",
  prévenir: "avertir",
  photo: "cliché photographie photographe",
  document: "paperasse justificatif",
  maladie: "ordonnance opéré opérée médical médecin",
  signature: "parapher parapheur signataire",
  fournisseur: "prestataire importateur centrale",
  recette: "ingrédient ingrédients préparation dosage",
  réservation: "réservé réservée no-show",
  publication: "story reel poster hashtag",
  virement: "rib iban prélèvement",
  téléphone: "smartphone portable",
};
