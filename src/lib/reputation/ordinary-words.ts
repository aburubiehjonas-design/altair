/**
 * Mots des reproches ordinaires (attente, prix, bruit, goût, service, table), français et anglais (tour 29, CA21-04).
 *
 * Une liste de sujets graves ne sera jamais complète : « une vis dans ma purée », « un homme filmait dans les toilettes »
 * passaient. Pour un avis 1 à 3 ★ avec un texte, la règle est donc inversée : la réponse ne part seule que si TOUS les mots
 * sont ici. Un mot inconnu ne juge pas l'avis, il demande une relecture. Ne pas ajouter ici un mot qui peut dire un fait grave
 * (cru, verre, odeur, nuit, ventre, touché, refusé, crié, noir, étranger…).
 *
 * Écriture : sans accents ni majuscules, pluriel et féminin réguliers compris ; « mot* » accepte toutes les fins.
 */
const LISTS = [
  // Petits mots
  `a ai ait aient ais ait as au aux avec avons avez avait avaient avais avoir aura aurait auraient aurais aurions ayant auront eu eut
   afin ainsi alors apres assez aucun aujourd hui aussi autant autour autre autrement avant bah bas beaucoup ben bien bof bon bonne boh bref
   c ca car ce cela celle celui ceci cet cette ceux ces chacun chaque chez ci comme comment completement contre d dans de deja dehors demi depuis
   derriere des dessous dessus devant du durant elle elles en encore enfin ensuite entre environ es est et etant ete etes etre etait etaient etais
   etions sera serait seront seraient serais sommes suis sont soit soient eux fois fort franchement globalement guere hein helas heureusement hier
   honnetement hormis hors ici il ils jamais je juste l la laquelle le lequel les lesquels leur leurs lors lorsque lui m ma mais malgre
   malheureusement me meme memes merci mes mieux min minimum mille moi moins mon moyennement n ne neanmoins ni nos notre nous nul nulle non on ok or ou
   oui outre par parce parfois parmi part partout pas pendant personnellement peu peut peuvent peux pourrait pourraient pourrais plus plusieurs
   plutot point pour pourquoi pourtant pres presque prochain prochainement puis puisque qu quand quant que quel quelle quelqu quelque quelques qui
   quoi quoique rarement re rien s sa sans sauf se selon ses seul seule seulement si simplement sinon soi son sous souvent super sur surtout t ta
   tandis tant te tel telle tellement tes ton totalement toujours tous tout toute toutes tres trop tu un une unes uns vers via voici voila vos votre
   vous vraiment vraie vrai vu y absolument carrement clairement evidemment extremement forcement normalement serieusement visiblement apparemment
   actuellement finalement vite bientot longtemps tard tot`,
  // Temps, nombres, repères
  `heure h minute mn quart midi soir soiree samedi dimanche lundi mardi mercredi jeudi vendredi semaine week end weekend jour journee mois an annee
   janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre ete hiver printemps automne matin moment temps deux trois
   quatre cinq six sept huit neuf dix douze quinze vingt trente quarante cinquante soixante cent dizaine premier premiere deuxieme second dernier
   derniere euro eur paris parisien quartier rue place france ville debut milieu fin suite horaire ouverture fermeture`,
  // Lieu, table, réservation
  `restaurant resto brasserie bistrot bistro cafe bar adresse endroit etablissement lieu maison enseigne salle terrasse table chaise banquette
   comptoir cadre decor deco decoration ambiance atmosphere vue interieur exterieur entree coin espace etroit serre place pret prete assis* installe* reserv*
   telephone appel appele appeler site internet annule* complet vide plein bonde monde foule touriste touristique attrape piege bruit
   bruyant bruyante brouhaha musique calme lumiere sombre chaud chaude chaleur froid froide climatisation clim chauffage toilettes toilette wc
   propre proprete sale salee nettoye* debarrass* serviette nappe couvert couverts assiette carafe`,
  // Service
  `service serveur serveuse serveurs serveuses serveuse servi servie servis servies servir sert servent personnel equipe patron patronne gerant gerante
   direction responsable manager chef cuisinier cuistot barman hotesse accueil accueilli accueillie accueillis accueillir accueillant accueillante aimable
   aimables amabilite sourire souriant souriante sympa sympathique gentil gentille agreable desagreable impoli impolie poli polie politesse froideur antipathique
   arrogant arrogante hautain hautaine condescendant condescendante blase* deborde* organise* organisation desorganis* professionnel professionnelle professionnalisme
   professionalisme amateur incompetent* competent* efficace inefficace lent lente lenteur long longue interminable rapide rapidement rapidite vitesse retard
   expedi* presse pression attente attend* attendu ignore* oubli* erreur trompe tromper commande* commander apporte* amene* arrive* arriver venu venue venir vient viennent
   revenir revien* reviendr* retourn* reclam* demand* redemand* relanc* excuse* excuser explication explique* parle parler repondu repondre reponse geste commercial
   commerciale effort effectif attention attentif attentive attentionne* disponible disponibilite absent absente suivi conseil conseille* conseiller recommand* deconseill*
   client clientele cliente clients respect considerat* consideration mepris plateau pourboire`,
  // Cuisine
  `plat menu carte formule repas dejeuner diner souper manger mange mangee manges mangeable immangeable cuisine cuisson cuit cuite cuisine* recette nourriture
   bouffe produit ingredient qualite gout gouteux gustatif saveur savoureux savoureuse fade insipide sel sale poivre epice* sucre* acide gras grasse huileux sec seche dur
   dure caoutchouteu* mou molle tiede rechauffe* surgele* congele* industriel* boite micro ondes onde maison frais fraiche fraicheur moelleux croustillant croquant
   tendre delicieu* delice delices tuerie bijou papille* emoi havre pur bon nerf* nerveuse excellent* correct correcte moyen moyenne mediocre mauvais mauvaise passable quelconque banal banale basique ordinaire simple decevant* deception
   decu* decevoir nul catastroph* horrible affreux degoutant ecoeurant infect infecte lamentable minable pitoyable inadmissible inacceptable honteux honte scandaleux
   entrecote steak frites frite burger hamburger viande boeuf veau agneau canard poulet poisson saumon thon cabillaud moules moule pizza pates pate risotto riz
   legume salade tomate avocat fromage camembert oeuf oeufs omelette croque monsieur madame tartare jambon saucisse soupe oignon gratin dauphinois puree sauce mayonnaise ketchup
   moutarde beurre pain baguette dessert tarte tatin gateau moelleux chocolat creme glace sorbet mousse profiteroles crepe gaufre patisserie
   petit petite grand grande gros grosse enorme minuscule portion quantite copieux copieuse genereux genereuse chiche ridicule faim
   boisson biere vin bouteille cocktail mojito spritz champagne aperitif apero cidre soda coca jus eau the cafe expresso espresso cappuccino digestif pichet
   specialite tradition* francais francaise vegetarien vegetarienne vegan presentation presente dresse* accompagn* garniture assaisonn* arrivage saison`,
  // Prix
  `prix cher chere tarif addition note montant supplement exagere* excessif excessive exorbitant* abus* abusif abusive eleve elevee rapport valeur vaut valait valoir merite* argent
   paye payer payee paie payes cout coute couter coutait gratuit ticket promotion budget raisonnable justifie* injustifie* surcote* hausse augment* baisse`,
  // Avis, personnes, verbes courants
  `avis etoile google experience visite passage impression sentiment attente attentes dommage regret* espere* esperer espoir probleme souci bemol point points positif
   negatif positive negative chose fait faite faire faisait font fais dit dire disait disant va vais aller allez allons alle allee allees allait vont ira irai irons iront passe passer
   passee passait passes pris prise prendre prend prenons prenez prenait donne donner donnee met mettre mis mise mettait laisse laisser voir voit voyait voyant regarde* regarder cherche
   chercher trouve trouver trouvons pense penser pensais pensait crois croire semble semblait sembl* aime aimer aimerais aurait voulu vouloir veut voulait voulais voulions voudrais pouvoir
   pouvait pouvions pouvais pu du devoir doit doivent devait devrait devraient fallu faut fallait faudrait eviter evite evitez fuir fuyez reste rester restait reste restes partir parti
   partie partis partait essaye* essayer teste* tester goute* change changer changement ameliorer amelioration progres mieux pire comprendre compris comprends comprend savoir sais sait
   savait venons etait choisi choisir choix entendre entendu connu connaitre connais connait famille couple enfant enfants mari femme fille fils mere pere parents ami amie amis amies collegue
   groupe personne personnes gens convive anniversaire occasion fete vacances sortie habitue* habituel* ancien ancienne nouveau nouvelle nouveaute proprietaire changement souvenir plaisir
   agreablement bonjour bonsoir cordialement desole* triste ennuy* fatigu* enerve* agac* patience patient patienter perdu perdre perte gache* gacher rate* manque* manquer manquait totale total
   gros vraiment niveau hauteur standing reputation connue celebre situe* situation emplacement idealement proche loin cote face derriere different differente pareil normal normale anormal
   possible impossible difficile facile important importante certain certaine certains general ensemble reel reelle grave
   retenu cause raison effet cas type genre sorte maniere facon forme bout reprise reprises`,
  // Compliments d'un avis mitigé (3 ★)
  `ideal* soleil adorable adorables depann* interessant interessante honnete impeccable* dynamique serviable* prevenant* efficacement convivial* typique authentique
   incontournable formidable genial* top bravo felicitation* bienveillan* discret discrete abordable abordables suffisant suffisante varies honorables convenable* acceptable`,
  // Autres mots courants des reproches ordinaires
  `ans copain copine perle folie jusqu decouverte pardonn* propos* glacia* semelle couper coupe discut* occuper occupe occupent exceptionnel* cantine magret avions pluie mot ressort* bancal bancale tache tachee importe errone* magnifique
   entend entendait peine sublime superbe parfait* joli jolie beau agreab* charmant* chaleureu* confort* inconfort* cosy moderne vieillot* vieux vieille use usee defraichi*
   renov* style elegan* simplicite raffine* fine fin finesse gastronomi* chic original* creati* varie* variete limite* restreint* reduit* unique fixe ardoise affiche* afficher annonce* indique*
   prevu prevue prevenu prevenir prevenus previent informe* precise* verifi* confirm* signale* rappel* montre* montrer explique remarque* note notee constate* apprecie* apprecier
   apprecia* satisf* insatisf* convaincu* convainc* enchante* ravi ravie surpris* etonn* choqu* frustr* contrarie* mecontent* content* insupportable penible agit* stress* bacle*
   negligen* neglige* baclee desinvolt* indifferen* nonchalan* motive* souriaient forme* formation manque debout assise dos coude* colle* collee loin eloigne* attablee attables attabler
   ferme fermee fermer ouvrir ouvert ouverte devanture vitrine etage sous-sol parking metro gare tour eiffel musee monument trocadero champ mars seine
   raccourci* accelere* depeche* expedier debarras* enleve* retire* retirer remplace* remplacer refait refaire remise offert offerte offrir geste
   gestes tente* tenter oblige* impose* imposer refile* vendre vend vendu vendent proposait suggere* conseillait commandait
   assiettes bol verres fourchette cuillere serviettes nappes papier plastifie* plateau sel poivrier corbeille mie rassis rassie croute garni garnie feuille rondelle tranche
   morceau morceaux filet cote cotelette bavette faux-filet faux onglet souris confit confite magret andouillette boudin escargot huitre crevette calamar sole lotte truite bar daurade
   chevre bleu roquefort raclette fondue tartiflette quiche croissant brioche tartine sandwich wrap kebab sushi ramen nouilles curry poke bowl falafel houmous champignon courgette
   aubergine epinard haricot carotte pomme poire fraise framboise citron orange cerise banane mangue ananas vanille caramel noisette amande pistache speculoos tiramisu panna cotta
   cheesecake brownie cookie fondant ile flottante baba rhum the infusion sirop limonade jus milkshake eaux robinet plate gazeuse rouge blanc    surcuit* mijote* grille* grillee poele* vapeur frit frite friture panee pane decongele* micro-ondes pasteu* aqueu* liquide epais epaisse visqueu* pateu* spongieu* elastique
   filandreu* nerveu* coriace mache macher arome parfum* relev* releve equilibr* desequilibr* lourd lourde leger legere digeste goutu goutue
   arrete* arreter continu* commence* commencer recommenc* termine* terminer fini finie finir finit debute* suivant suivante precedent* fallait durer dure duree durait
   comporte* comportement caractere humeur ton voix sourires attitude air equipes salaries stagiaire saisonnier debutant* experimente*
   compte compter euros centimes monnaie carte bancaire especes cheque titre ticket total prix* plafonne* rentab* profit* business commerce marketing reseaux instagram
   internet application livraison livreur emporter emporte sac carton barquette
   dommages esperance bref cote revanche contraire encontre lieu aucune environ quasi quasiment plutot limite carrement mention honorable bonus malus conclusion resume detail details
   fait reflet refletent justif* explicable comparaison compar* similaire identique voisin voisine alentour alentours ailleurs autres plein centre passant passants clientele locaux
   cinema theatre spectacle concert match television ecran tele radio volume son sono fort forte bebe poussette chaise haute menus enfance grands parents cousin soeur frere mamie papi
   romantique mariage bapteme noel nouvel reveillon valentin fetes ferie feries brunch gouter snack happy hours`,
  // Tour 43 : mots de tous les jours qui retenaient des avis sans rien de grave
  `ont maintenant cependant toutefois ligne reproche redire revoir saluer salue jeune jeunes originaux charme largement deplorable ame mangeur mangeurs repart* perfectible desirer reprocher`,
  // Tour 89 : compliments et reproches de tous les jours qui attendaient une relecture pour rien
  `chapeau generosite reussi* grace hilarant* drole* craign* defaut fond moitie tort court courte chauffe chauffee dinette assourdissant* soupir* correspond* lire lu lus
   devor* pause talent* interet bouchonne* aimez`,
  // Anglais
  `a about above after again ago all almost already also although always am an and another any anyone anything are aren around as ask asked asking at away awful back bad bar be because been
   beer before behind being best better between big bill bit bland boring both bread breakfast bring brought but by came can cannot can't cheap cheese chicken chips cocktail coffee cold come coming
   could couldn cooked course crowded customer day decent delicious dessert did didn didnt different dining dinner dirty disappoint* dish dishes do does doesn don done dont dry eat eating else enough
   especially even evening ever every everything expect* expensive experience extremely fair family far few finally fine first fish five flavour flavor flavourless food for forgot forgotten found four
   french fresh friend friends fries friendly from front full get getting give given go going gone good got great group had hadn half hard has hasn have haven he her here him his horrible hot hour hours how
   however i if ignored in inside instead into is isn it its just kitchen know large last late least leave left less like little ll location long look looked looking lot loud lovely lukewarm lunch made
   make many maybe me meal mediocre menu min mins minute minutes more most mostly much music my need needed never new next nice nicer no noise noisy none nor not nothing now of off ok okay old on once one
   only or order ordered ordering other our out outside over overcooked overpriced oversalted owner paid paris pasta pay paying people place plate plates please polite poor poorly portion portions
   pretty price prices priced pricey probably quality quick quickly quite rather re really reservation reservations restaurant restaurants review reviews right room rubbish salad salt salty same sat sauce
   say saying seat seated seating see seem seemed serve served server service serving several she should shouldn since single slow slowly small smile so some someone something soon soup staff star stars
   starter starters steak still table tables take taken taking tasted taste tasteless tasty tell ten terrace terrible than thank thanks that the their them then there these they thing things think third this
   those though three time times tiny to told too took tough tourist tourists touristy trap tried try trying two under underwhelming unfortunately unfriendly until up us ve very visit visited wait waited
   waiter waiters waiting waitress walk walked want wanted warm was wasn waste water way we well went were weren what when where which while who why will wine with without won worse worst worth would
   wouldn wrong year years yes yet you your zero burger pizza average drink drinks twice special apologise* apologize* apology apologies sorry offered offer bring selection choice options option vegetarian vegan chewy tough cooked grilled fried frozen microwaved greasy oily stale soggy bitter sweet spicy texture freshly ingredients presentation decor music crowded cramped tight space corner window view amazing perfect excellent beautiful cute atmosphere ambience ambiance vibe busy empty closed open opening queue line cost costs charge euros pounds dollars tap sparkling red white wine lamb duck fish salmon seafood shrimp mussels oysters snails onion beef pork ham omelette crepe crepes waffle croissant pastry mousse tart ice vegetables veggies potato potatoes mash gravy mayo mustard butter tomato lettuce hungry hungrier husband wife kids child children son daughter mother father parents family birthday anniversary holiday trip honeymoon couple waitresses host hostess bartender owner manager chef cook cooks english speak spoke speaking language smile smiled smiling cold dismissive arrogant abrupt snooty average ordinary basic simple plain uninspired unimpressed unimpressive regret recommend recommended recommendation return returning returned reviews rating rated google internet online website location located near close next nearby tower eiffel museum metro station street neighborhood neighbourhood avoid money value extra tip attitude attentive unprofessional disorganised disorganized rushed cooking egg eggs cake chocolate cream`,
];

/** Même mot au pluriel ou au féminin : « longues » et « longue » → « long ». */
const stem = (w: string) => (w.length > 3 ? w.replace(/(?:es|s|x|e)$/, "") : w);

const EXACT = new Set<string>();
const PREFIXES: string[] = [];
for (const w of LISTS.join(" ").split(/\s+/)) {
  if (w.endsWith("*")) PREFIXES.push(w.slice(0, -1));
  else if (w) EXACT.add(w).add(stem(w));
}

const known = (w: string) =>
  w.length < 2 || EXACT.has(w) || EXACT.has(stem(w)) || PREFIXES.some((p) => w.startsWith(p));

/** Emojis qui disent à eux seuls un fait grave : nausée, malaise, animaux, secours, mort, sang. */
const ALARMING =
  /[\u{1F922}\u{1F92E}\u{1F912}\u{1F915}\u{1FAB3}\u{1F400}\u{1F401}\u{1FAB0}\u{1FAB1}\u{1F691}\u{1F480}\u{1FA78}\u2620]/gu;

/** Emoji de nausée, de secours, de sang… : compris dans toutes les langues. */
export const alarmingEmoji = (text: string) => (text.match(ALARMING) ?? []).length > 0;

/** Mots qui ne sont ordinaires que dans ces tournures : « un verre de vin », « une crème brûlée », « pas mal ». */
const HARMLESS =
  /(?<!\p{L})(?:verres? d(?=e\s|['’])|glass(?:es)? of|cr[eè]mes? br[uû]l[eé]es?|pas (?:si |trop )?mal(?! (?:au|aux|à|a) )|pas besoin|fausses? notes?|courants? d['’]air|(?:grand|coups? de|bon|de tout|bon et grand) c(?:œ|oe)urs?|(?:fond(?:ait|ant)?|eau|explosion|plein) (?:dans |à |en )(?:la )?bouche|la porte [aà] c[oô]t[eé]|(?:coinc[eé]+s?|plac[eé]+s?|assis|install[eé]+s?|table|c[oô]t[eé] de|pr[eè]s de|devant|face [aà]) (?:entre |pr[eè]s de |[aà] c[oô]t[eé] de |devant |juste |contre |derri[eè]re |face [aà] )?la porte(?: d['’]entr[eé]e| des toilettes| de la cuisine)?(?=\s*(?:et |,|\.|!|$))|coinc[eé]+s? (?=entre |contre |pr[eè]s )|belles? (?=vue|salle|terrasse|adresse|carte|assiette|d[eé]co|pr[eé]sentation|ambiance|d[eé]couverte|surprise))/giu;

/** Mots (ou emojis) d'un avis qui ne sont pas des reproches ordinaires, tels qu'ils sont écrits. Vide : rien d'inhabituel. */
export function unusualWords(text: string | null | undefined): string[] {
  if (!text) return [];
  const out = new Set<string>(text.match(ALARMING) ?? []);
  for (const raw of text
    .replace(HARMLESS, " ")
    .toLowerCase()
    .match(/[\p{L}\p{M}]+/gu) ?? []) {
    const w = raw.normalize("NFD").replace(/\p{M}/gu, "").replace(/œ/g, "oe").replace(/æ/g, "ae");
    if (!known(w)) out.add(raw);
  }
  return [...out];
}
