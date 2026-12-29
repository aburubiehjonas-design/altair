/**
 * Un salarié parle de lui (IA.LTAIR, audit 360°, tour 187) : « mon patron refuse mes congés », « je suis malade, je fais
 * quoi ? ». Ces questions donnaient les chiffres du restaurant ou les consignes du responsable. Chaque phrase est récrite
 * en une question fixe, qui mène à sa règle. Fiches officielles relues le 29/12/2026.
 */
import type { RegleDite } from "./regles-dites";

/** Celui qui commande, vu par le salarié. */
const CHEF =
  "(?:(?:mon |ma |le |la )(?:patron(?:ne)?|chef|cheffe|responsable|directeur|directrice|employeur|employeuse|gerante?|manager|boss)|on)";
const JOUR = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
const QUAND = `(?: (?:demain|aujourd hui|ce soir|ce midi|ce week end|cette semaine|la semaine prochaine|${JOUR}(?: prochain)?))?`;
const phrase = (re: string) => new RegExp(`^(?:est ce que |est ce qu )?(?:${re})$`);
const ET_ALORS =
  "(?: (?:je fais quoi|je dois faire quoi|que faire|qu est ce que je fais|comment faire|j ai le droit|il a le droit|c est normal|c est legal))?";

export const SALARIE_DITES: readonly (readonly [RegExp, string])[] = [
  [
    phrase(
      "(?:est ce qu )?(?:je peux|on peut|comment|l equipe peut|un salarie peut) (?:je )?(?:pointer|badger) (?:depuis|avec|sur) (?:mon|son|le|un) (?:telephone|portable|mobile|smartphone)",
    ),
    "pointer depuis son mobile",
  ],
  [
    phrase(
      `${CHEF} (?:ne )?(?:me (?:paie|paye)|veut me payer|m a paye) (?:une partie |des heures |mes heures (?:sup\\w* )?)?(?:au (?:noir|black)|en (?:liquide|especes) sans (?:fiche de paie|bulletin))${ET_ALORS}|${CHEF} (?:ne )?m a (?:pas|jamais) declaree?${ET_ALORS}|je (?:travaille|bosse) au (?:noir|black)${ET_ALORS}|je (?:ne )?suis pas declaree?${ET_ALORS}`,
    ),
    "mon employeur ne me declare pas",
  ],
  [phrase("(?:le )?travail (?:au (?:noir|black)|dissimule)"), "amende travail dissimule"],
  [
    phrase(
      "(?:un |une |ma |mon )(?:salariee?|serveu(?:r|se)|employee?|cuisini(?:er|ere)) (?:est )?enceinte (?:elle )?(?:doit|est obligee de) (?:me )?(?:le dire|prevenir)(?: quand)?",
    ),
    "une salariee enceinte doit elle le dire",
  ],
  [
    phrase(
      `(?!on )${CHEF} (?:veut |peut |m a )?(?:me )?(?:faire signer|fait signer|demande de signer) (?:un |une |des |ce |cette )(?:papiers?|documents?|lettre|rupture conventionnelle|avenant|contrat|feuille)${ET_ALORS}|je (?:dois|suis oblige de|suis obligee de) signer (?:un |une |ce |cette )(?:papier|document|lettre|rupture conventionnelle|avenant)`,
    ),
    "on me demande de signer un papier",
  ],
  [
    phrase(
      `${CHEF} (?:me demande de |veut me faire |me fait |peut me faire )(?:payer|rembourser) (?:une |l |les |mes |mon )(?:erreurs?|ecarts?|trou|manque)(?: de (?:la )?caisse)?${ET_ALORS}`,
    ),
    "faire payer un verre casse a un salarie",
  ],
  [
    phrase(
      "j ai (?:fini|termine) a \\d+ ?h(?:eures?)?(?: \\d+)?(?: hier(?: soir)?| cette nuit)? (?:est ce que )?je (?:peux|dois) (?:reprendre|recommencer|revenir) a \\d+ ?h(?:eures?)?(?: \\d+)?",
    ),
    "combien de repos entre deux journees",
  ],
  [
    phrase(
      `(?:je peux|j ai le droit de|on peut) refuser (?:les |des |mes )heures sup\\w*|${CHEF} (?:peut |m |me )?(?:oblige a |force a |obliger a |forcer a )?(?:m )?(?:impose|imposer|faire) (?:des |les )heures sup\\w*${ET_ALORS}`,
    ),
    "refuser des heures sup",
  ],
  [
    phrase(
      "(?:j ai|on a) droit a (?:une |la )mutuelle|(?:mon patron|mon employeur|le patron) (?:doit|est oblige de) (?:me )?(?:payer|donner|proposer) (?:une |la |ma )mutuelle",
    ),
    "la mutuelle d un salarie",
  ],
  [
    phrase(
      `je (?:travaille|bosse|commence|finis) (?:quand|a quelle heure|quel jour)${QUAND}|(?:quand|a quelle heure) (?:est ce que )?je (?:travaille|bosse|commence|finis)${QUAND}|je suis (?:de repos|en repos) quand${QUAND}`,
    ),
    "mes horaires",
  ],
  [
    phrase(
      "(?:il me reste|j ai|j ai encore) combien de (?:jours de )?(?:conges?|vacances)(?: payes)?(?: restants?)?|combien de (?:jours de )?(?:conges?|vacances)(?: payes)? (?:il me reste|j ai|me reste t il)",
    ),
    "mon compteur de conges a moi",
  ],
  [
    phrase(
      `${CHEF} (?:me |m a |a )?(?:refuse|annule|change|deplace)(?: de me donner)? mes (?:jours de )?(?:conges?|vacances|dates de (?:conges|vacances))${ET_ALORS}|mes (?:conges?|vacances) (?:sont |ont ete )(?:refuse|annule|change|deplace)e?s${ET_ALORS}`,
    ),
    "mon employeur refuse mes conges",
  ],
  [
    phrase(`(?:je suis|j suis|je tombe|je suis tombee?) malade(?: aujourd hui| ce matin| demain)?${ET_ALORS}`),
    "je suis malade et je dois travailler",
  ],
  [
    phrase(
      `${CHEF} (?:ne )?(?:me (?:paie|paye)|m a) (?:toujours |encore )?(?:pas|jamais) (?:(?:paye|paie|regle) )?(?:mes heures(?: sup\\w*)?|mon salaire|ma paie|ma paye|mes conges|mes jours feries)${ET_ALORS}|(?!on )${CHEF} me doit (?:de l argent|des sous|des heures(?: sup\\w*)?|mon salaire)${ET_ALORS}|on me doit combien d heures|mes heures sup\\w* (?:ne )?(?:sont|ont) (?:pas|jamais) (?:ete )?payees${ET_ALORS}`,
    ),
    "mon patron ne me paie pas mes heures",
  ],
  [
    phrase(
      `${CHEF} (?:me |m )(?:crie|hurle|insulte|humilie|rabaisse|harcele|menace|parle (?:tres )?mal|crie dessus|hurle dessus)(?: dessus)?(?: (?:tout le temps|tous les jours|au travail|devant (?:tout le monde|les clients|l equipe)))?${ET_ALORS}|je (?:suis|me fais) (?:harcelee?|harceler|insultee?|insulter|humiliee?|humilier)(?: au travail)?${ET_ALORS}`,
    ),
    "on me traite mal a mon travail",
  ],
  [
    phrase(
      `je me suis (?:un peu )?(?:coupee?|brulee?|blessee?|fait mal) (?:au travail|en cuisine|au restaurant|pendant (?:le|mon) service)${ET_ALORS}`,
    ),
    "je me suis blesse a mon travail",
  ],
  [
    phrase(
      `(?:j ai|je n ai) (?:toujours |encore )?(?:pas|jamais) (?:eu |recu |signe )(?:mon |de |le )contrat(?: de travail)?${ET_ALORS}|${CHEF} (?:ne )?m a (?:toujours |encore )?(?:pas|jamais) (?:donne|fait signer|envoye) (?:mon |de |le )contrat(?: de travail)?${ET_ALORS}|je travaille sans contrat${ET_ALORS}`,
    ),
    "je n ai pas eu mon contrat de travail",
  ],
  [
    phrase(
      "je suis en (?:periode d )?essai (?:est ce que )?(?:(?:comment )?je peux |comment )(?:partir|arreter|demissionner|quitter)(?: quand)?|je (?:veux|peux) (?:arreter|quitter|rompre) ma periode d essai",
    ),
    "je pars pendant ma periode d essai",
  ],
  [
    // Les autres suites (« et je saigne ») restent lues comme une urgence.
    phrase(
      "je suis enceinte(?: (?:je dois le dire(?: quand| a qui| a mon (?:patron|chef|employeur))?|quand (?:le dire|prevenir|je dois le dire)|je dois prevenir (?:qui|quand)|je fais quoi|j ai droit a quoi|quels sont mes droits))?",
    ),
    "je suis enceinte et je suis salariee",
  ],
  [
    phrase(
      "(?:je peux |j ai le droit d |comment |je voudrais |je veux )(?:avoir|demander|obtenir|recevoir) (?:un |mon )acompte(?: sur (?:mon salaire|ma paie|ma paye))?|j ai droit a un acompte",
    ),
    "je veux un acompte sur mon salaire",
  ],
  [
    phrase(
      "(?:je peux|on peut|j ai le droit de|comment) (?:voir|connaitre|savoir) (?:le |les )salaires? (?:des autres|de mes collegues|de mon collegue|de ma collegue)",
    ),
    "le salaire de mes collegues",
  ],
  [
    phrase(
      "(?:je peux |j ai le droit de |j ai le droit d )(?:travailler|bosser) (?:dans (?:deux|2|un autre) (?:restaurants?|endroits?)|pour (?:deux|2) (?:patrons|employeurs)|ailleurs)(?: en meme temps)?|(?:je peux |j ai le droit d )avoir (?:deux|2) (?:employeurs|patrons|emplois|contrats|boulots|travails)|(?:un salarie |une salariee |mon serveur |ma serveuse |mon cuisinier )(?:a|peut avoir) (?:deux|2) (?:employeurs|patrons|emplois)",
    ),
    "travailler pour deux employeurs",
  ],
  [
    phrase(
      `(?:je dois |${CHEF} (?:peut |veut )?me faire |${CHEF} me fait )(?:payer|rembourser) (?:la casse|ce que j ai casse|(?:un |une |le |la |les )(?:verres?|assiettes?|bouteilles?)(?: cassee?s?)?)${ET_ALORS}|(?:un |une |mon |ma )(?:salariee?|serveu(?:r|se)|cuisini(?:er|ere)|commis|plongeur) casse (?:un |une |des |la )(?:verres?|assiettes?|vaisselle|bouteilles?) (?:il |elle )(?:paie|paye|rembourse|doit payer|doit rembourser)`,
    ),
    "faire payer un verre casse a un salarie",
  ],
  [
    phrase(
      "(?:j arrive|je vais arriver|je suis|je vais etre|je serai) en retard (?:je (?:previens|dis|appelle) (?:qui|a qui)|qui (?:je previens|prevenir|appeler)|je dois prevenir qui|je fais quoi)",
    ),
    "je suis en retard a mon travail",
  ],
  [
    phrase(
      "(?:ou|comment) (?:est ce que )?(?:je )?(?:peux )?(?:vois|voir|trouve|trouver|recupere|recuperer|telecharge|telecharger|avoir|est|sont) (?:ma|mes|mon) (?:fiches? de (?:paie|paye)|bulletins? (?:de (?:paie|paye|salaire))?|bulletins?)",
    ),
    "ma fiche de paie a moi",
  ],
  [
    phrase(
      "(?:j ai|on a) droit (?:a un |au |a mon )repas(?: (?:au travail|pendant le service|tous les jours))?|je peux manger au (?:travail|restaurant)(?: gratuitement)?",
    ),
    "le repas du personnel",
  ],
  [
    phrase(
      "(?:je veux |je voudrais |comment (?:je peux )?|je dois )(?:changer|modifier) (?:de |mon )(?:numero(?: de telephone)?|telephone|adresse|rib|adresse mail|e mail)",
    ),
    "changer mes coordonnees personnelles",
  ],
  [
    phrase(
      "(?:je pars en vacances )?(?:(?:j ai droit a |je peux (?:prendre|poser) |on peut (?:prendre|poser) )?combien de (?:jours|semaines)(?: de (?:conges?|vacances))? d affilee|combien de (?:jours|semaines) d affilee (?:de |en )(?:conges?|vacances)|(?:je peux (?:prendre|poser) |on peut (?:prendre|poser) )(?:3|4|5|trois|quatre|cinq) semaines(?: de (?:conges|vacances))?(?: d affilee)?)",
    ),
    "la duree des conges d affilee",
  ],
  [
    phrase(
      "qui choisit les dates (?:de |des )(?:conges?|vacances)|(?:mon patron|mon employeur) (?:peut (?:m )?imposer|(?:m )?impose) (?:mes |les |des )(?:conges?|vacances)",
    ),
    "un salarie choisit ses dates de conges",
  ],
  [
    phrase(
      `mon cdd (?:se )?(?:finit|termine|s arrete|arrive a la fin)(?: bientot| dans .+| le .+| ce mois ci| fin \\w+)?(?: (?:il se passe quoi|j ai droit a quoi|je fais quoi|et apres))?|a la fin de mon cdd j ai droit a quoi`,
    ),
    "la fin de mon cdd a moi",
  ],
  [
    phrase(
      `${CHEF} (?:me |m )(?:demande de |fait |appelle pour |rappelle pour |oblige a |force a )?(?:venir|revenir|travailler|rappelle|appelle)(?: travailler| au travail)? (?:pendant|sur) mes (?:conges?|vacances)${ET_ALORS}|rappeler un salarie (?:en|pendant ses) (?:conges?|vacances)`,
    ),
    "travailler pendant ses conges",
  ],
  [
    phrase(
      "(?:je peux dormir |j ai |il faut |on doit avoir )?combien d heures (?:de repos )?entre (?:deux|2) (?:services|jours|journees|shifts)|combien d heures (?:de repos )?(?:entre|apres) (?:la fermeture et l ouverture|une fermeture)",
    ),
    "combien de repos entre deux journees",
  ],
  [
    phrase(
      "(?:je peux prendre |j ai droit a |je veux )(?:un |des |combien de )?(?:jours?|conges?)(?: de conges?)? pour (?:mon|un) (?:mariage|pacs)|je me (?:marie|pacse)(?: j ai droit a (?:quoi|un jour|des jours|combien de jours))?",
    ),
    "conge pour un mariage",
  ],
  [
    phrase(
      "(?:mon (?:enfant|fils|bebe|petit)|ma fille) est malade(?: (?:j ai droit a (?:un jour|des jours|combien de jours|quoi)|je peux (?:rester|m absenter|ne pas venir)(?: a la maison| avec (?:lui|elle))?|je fais quoi))?|(?:un |le )?conges? (?:pour )?enfant malade|combien de jours (?:pour )?(?:un )?enfant malade|(?:un salarie|une salariee|mon serveur|ma serveuse) (?:est absente? |s absente )?(?:pour|car|parce que) (?:son|sa) (?:enfant|fils|fille) (?:est )?malade",
    ),
    "absence pour un enfant malade",
  ],
];

const SP = "https://www.service-public.gouv.fr/particuliers/vosdroits/";
const regle = (question: string, dit: RegleDite["dit"]): RegleDite => ({ si: [new RegExp(`^${question}$`)], dit });

export const REGLES_SALARIE: readonly RegleDite[] = [
  regle("mon compteur de conges a moi", {
    titre: "Vos congés",
    texte:
      "Votre compteur de congés est dans « Mon planning ». Vos demandes et leur réponse sont dans la page « Absences » du même endroit. Pour le compteur d'une autre personne, donnez-moi son prénom, par exemple « Combien de congés il reste à Lou ? ».",
    page: { href: "/mon-planning", label: "Ouvrir Mon planning" },
    certitude: "partielle",
  }),
  regle("mon employeur refuse mes conges", {
    titre: "Des congés refusés ou changés",
    texte:
      "L'employeur peut refuser des dates, par exemple si le restaurant a beaucoup de travail, mais pas sans raison ni un congé pour un événement familial. Demandez la raison et proposez vite d'autres dates, par écrit. Une fois vos dates acceptées, il ne peut plus les changer moins d'un mois avant le départ, sauf circonstances exceptionnelles. Ne partez pas malgré un refus. Source : Service-Public.",
    source: { label: "Service-Public, refus de congés payés", url: `${SP}F12803` },
    certitude: "sure",
  }),
  regle("je suis malade et je dois travailler", {
    titre: "Vous êtes malade",
    texte:
      "Prévenez votre responsable tout de suite, avant l'heure du service, par téléphone puis par message. Si un médecin vous arrête, envoyez l'arrêt à l'Assurance Maladie dans les 48 heures et donnez le volet 3 à votre employeur. Vomissements, diarrhée, fièvre ou plaie infectée : dites-le, et ne touchez pas aux aliments. Si vous allez très mal, appelez le 15 ou le 112. Source : Service-Public.",
    source: { label: "Service-Public, arrêt maladie du salarié", url: `${SP}F303` },
    certitude: "sure",
  }),
  regle("on me traite mal a mon travail", {
    titre: "Des cris, des insultes ou du harcèlement au travail",
    texte:
      "Vous n'avez pas à l'accepter. Notez chaque fait : la date, les mots, les témoins, et gardez les messages. Parlez-en à un autre responsable, au médecin du travail, à un représentant du personnel ou à l'inspection du travail. Des propos ou des gestes répétés qui abîment votre santé peuvent être du harcèlement moral. Le 116 006 aide les victimes. En danger tout de suite, appelez le 17. Source : Service-Public.",
    source: { label: "Service-Public, harcèlement moral", url: `${SP}F2354` },
    certitude: "sure",
  }),
  regle("je me suis blesse a mon travail", {
    titre: "Vous vous êtes blessé au travail",
    texte:
      "Soignez d'abord. Une plaie se lave à l'eau et au savon, puis se presse avec un linge propre ; une brûlure passe vite sous l'eau tempérée. Si ça saigne beaucoup ou si c'est profond ou étendu, appelez le 15 ou le 112. Prévenez votre employeur le jour même, au plus tard dans les 24 heures, et demandez la feuille d'accident. Voyez un médecin, qui fait le certificat. Si l'employeur ne déclare pas l'accident, vous pouvez le faire vous-même dans les 2 ans. Source : Service-Public.",
    source: { label: "Service-Public, accident du travail", url: `${SP}F171` },
    certitude: "sure",
  }),
  regle("je n ai pas eu mon contrat de travail", {
    titre: "Vous n'avez pas reçu votre contrat",
    texte:
      "Demandez-le par écrit à votre employeur, avec la date de votre premier jour. Un CDD, un extra ou un temps partiel doit être écrit, et un CDD se remet dans les deux jours ouvrables. Demandez aussi la preuve que vous êtes déclaré. Gardez vos horaires et vos messages. Sans réponse, l'inspection du travail peut vous aider. Regardez d'abord dans vos documents : il y est peut-être déjà.",
    page: { href: "/mon-planning/documents", label: "Voir mes documents" },
    certitude: "partielle",
  }),
  regle("je suis enceinte et je suis salariee", {
    titre: "Vous êtes enceinte",
    texte:
      "Vous n'êtes pas obligée de le dire, et vous choisissez le moment. Il faut le faire au plus tard avant de partir en congé maternité, avec un certificat médical. Le dire plus tôt vous protège : votre poste peut être aménagé si vous portez lourd ou restez debout. Parlez-en à votre médecin ou au médecin du travail. Source : Service-Public.",
    source: { label: "Service-Public, dire sa grossesse à son employeur", url: `${SP}F1144` },
    certitude: "sure",
  }),
  regle("une salariee enceinte doit elle le dire", {
    titre: "Une salariée enceinte",
    texte:
      "Elle n'est pas obligée de vous le dire, et elle choisit le moment, au plus tard avant de partir en congé maternité, avec un certificat médical. Ne lui posez pas la question et ne changez rien contre elle. Si elle vous l'a dit, voyez avec elle et le médecin du travail ce qu'il faut alléger : charges lourdes, station debout, horaires tardifs. Source : Service-Public.",
    source: { label: "Service-Public, dire sa grossesse à son employeur", url: `${SP}F1144` },
    certitude: "sure",
  }),
  regle("mon employeur ne me declare pas", {
    titre: "Vous n'êtes pas déclaré",
    texte:
      "C'est interdit, et c'est l'employeur qui est en faute. Vous y perdez une partie de votre retraite, du chômage et de votre protection en cas d'accident. Demandez par écrit à être déclaré et à recevoir une fiche de paie. Gardez vos horaires, vos messages et les traces des sommes reçues. L'inspection du travail et l'Urssaf peuvent vous renseigner, et le conseil de prud'hommes peut être saisi.",
    certitude: "partielle",
  }),
  regle("on me demande de signer un papier", {
    titre: "On vous demande de signer un papier",
    texte:
      "Ne signez rien sans avoir tout lu et compris. Demandez une copie et du temps pour la relire chez vous : un bon employeur l'accepte. N'écrivez jamais une fausse date et ne signez pas une page vide. Une démission, une rupture d'un commun accord ou un changement de salaire ne se signent pas sous la pression. Dans le doute, demandez à un représentant du personnel, à un syndicat ou à l'inspection du travail.",
    certitude: "partielle",
  }),
  regle("refuser des heures sup", {
    titre: "Refuser des heures supplémentaires",
    texte:
      "En principe, non : à temps plein, l'employeur peut les demander, en prévenant assez tôt et sans dépasser les durées maximales. Vous pouvez refuser si elles ne sont pas payées, si vous êtes prévenu au dernier moment ou si votre repos n'est pas gardé. À temps partiel, ce sont des heures complémentaires, limitées par le contrat. Expliquez votre refus par écrit. Une clause ou une convention peut changer la règle.",
    certitude: "partielle",
  }),
  regle("la mutuelle d un salarie", {
    titre: "La mutuelle d'un salarié",
    texte:
      "Oui : l'employeur doit proposer une mutuelle à tous ses salariés et en payer au moins la moitié. Vous pouvez parfois la refuser, par exemple si vous en avez déjà une ou si votre contrat est court : cela se demande par écrit. Les papiers de votre dossier sont dans « Mon planning », à la page « Mes documents ».",
    page: { href: "/mon-planning/documents", label: "Voir mes documents" },
    certitude: "partielle",
  }),
  regle("pointer depuis son mobile", {
    titre: "Pointer avec un téléphone",
    texte:
      "Oui, si le responsable a ouvert ce choix pour le restaurant : le salarié pointe depuis la page « Pointer » de « Mon planning », ou en lisant avec son téléphone le QR code affiché sur la borne. Sinon, il touche son nom sur la tablette. Le choix se règle dans la pointeuse, à la page des réglages.",
    page: { href: "/mon-planning/pointer", label: "Ouvrir la page Pointer" },
    certitude: "partielle",
  }),
  regle("je pars pendant ma periode d essai", {
    titre: "Partir pendant la période d'essai",
    texte:
      "Oui, vous pouvez partir sans donner de raison. Prévenez 48 heures avant, ou 24 heures avant si vous êtes là depuis moins de 8 jours. Faites-le par écrit et gardez une preuve. Vos heures et vos congés gagnés vous sont payés. Source : Code du travail, L1221-26.",
    source: {
      label: "Code du travail, article L1221-26",
      url: "https://code.travail.gouv.fr/code-du-travail/l1221-26",
    },
    certitude: "sure",
  }),
  regle("je veux un acompte sur mon salaire", {
    titre: "Demander un acompte",
    texte:
      "Faites la demande dans « Mon planning ». Un acompte paie un travail déjà fait : à partir du 15 du mois, votre employeur ne peut pas le refuser, jusqu'à la moitié du salaire du mois. La somme est retirée de votre prochaine paie. Avant le 15, ou pour un travail pas encore fait, c'est lui qui décide.",
    page: { href: "/mon-planning/acompte", label: "Demander un acompte" },
    certitude: "partielle",
  }),
  regle("le salaire de mes collegues", {
    titre: "Le salaire des autres",
    texte:
      "Non : dans ALTAIR, chacun voit sa propre fiche, et les salaires sont réservés aux personnes qui gèrent la paie. Vous pouvez parler de votre salaire avec un collègue si vous le voulez tous les deux. Pour savoir si vous êtes bien payé, comparez avec la grille de la convention des hôtels, cafés et restaurants.",
    certitude: "partielle",
  }),
  regle("travailler pour deux employeurs", {
    titre: "Travailler pour deux employeurs",
    texte:
      "C'est possible, avec des limites. Toutes les heures s'additionnent : le maximum par jour et 48 heures par semaine valent pour les deux emplois réunis. Ne travaillez pas pour un concurrent de votre employeur sans son accord, et relisez votre contrat, qui peut contenir une clause d'exclusivité. L'employeur peut demander une attestation écrite que ces durées sont respectées. Source : Service-Public.",
    source: { label: "Service-Public, cumul d'emplois", url: `${SP}F1945` },
    certitude: "partielle",
  }),
  regle("je suis en retard a mon travail", {
    titre: "Vous allez être en retard",
    texte:
      "Appelez tout de suite votre responsable, ou le restaurant, et dites votre heure d'arrivée. Envoyez aussi un message : il garde une trace. En arrivant, pointez à l'heure réelle. Si c'est à cause des transports, gardez le justificatif.",
    certitude: "partielle",
  }),
  regle("ma fiche de paie a moi", {
    titre: "Votre fiche de paie",
    texte:
      "Elle est dans « Mon planning », à la page « Mes documents », dès que votre employeur l'a déposée. Vous pouvez l'ouvrir et la télécharger. Si le mois manque, demandez-la à votre responsable. Vous êtes responsable et vous voulez envoyer celles de l'équipe ? Demandez-moi « Comment distribuer les bulletins ? ».",
    page: { href: "/mon-planning/documents", label: "Voir mes documents" },
    certitude: "partielle",
  }),
  regle("changer mes coordonnees personnelles", {
    titre: "Changer vos coordonnées",
    texte:
      "Vos coordonnées sont dans « Mon planning », à la page « Moi ». Si un champ ne se change pas, demandez à votre responsable. Vous voulez changer celles d'un salarié ? Ouvrez sa fiche dans l'équipe.",
    page: { href: "/mon-planning/moi", label: "Ouvrir ma page" },
    certitude: "partielle",
  }),
  regle("la duree des conges d affilee", {
    titre: "Des congés d'affilée",
    texte:
      "Au plus 24 jours ouvrables d'affilée, soit 4 semaines. Et il faut prendre au moins une fois 12 jours ouvrables d'affilée, soit 2 semaines. Les dates restent à faire accepter par l'employeur. Source : Service-Public.",
    source: { label: "Service-Public, congés payés", url: `${SP}F2258` },
    certitude: "sure",
  }),
  regle("la fin de mon cdd a moi", {
    titre: "La fin de votre CDD",
    texte:
      "Il s'arrête à la date écrite, sans rien signer. Le dernier jour, l'employeur vous remet le certificat de travail, l'attestation France Travail et le solde de tout compte. Les congés que vous n'avez pas pris vous sont payés. Une prime de fin de contrat existe souvent, mais pas pour un extra ni un contrat saisonnier. Demandez tôt s'il y a une suite : si vous continuez à travailler après la date, le contrat devient en principe un CDI.",
    certitude: "partielle",
  }),
  regle("travailler pendant ses conges", {
    titre: "Travailler pendant ses congés",
    texte:
      "Un salarié n'a pas le droit de travailler pendant ses congés. Une fois les dates acceptées, l'employeur ne peut plus les changer moins d'un mois avant, sauf circonstances exceptionnelles. Un service plus chargé que prévu n'est en général pas une raison suffisante. Répondez par écrit, et cherchez ensemble une autre solution. Source : Service-Public.",
    source: { label: "Service-Public, congés payés", url: `${SP}F2258` },
    certitude: "partielle",
  }),
  regle("absence pour un enfant malade", {
    titre: "Un enfant malade",
    texte:
      "Le parent a droit à 3 jours par an pour un enfant de moins de 16 ans. C'est 5 jours si l'enfant a moins d'un an, ou avec au moins trois enfants de moins de 16 ans. Il envoie vite un certificat médical. La loi ne prévoit pas de salaire pour ces jours : la convention peut donner mieux. Source : Service-Public.",
    source: { label: "Service-Public, congé pour enfant malade", url: `${SP}F151` },
    certitude: "sure",
  }),
];
