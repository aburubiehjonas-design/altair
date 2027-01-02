/**
 * « Il faut… ? », « c'est obligatoire… ? », « qu'est-ce que je risque si… ? » : la règle et la suite (tour 269).
 * Placées en dernier, comme `je-peux.ts`, et muettes dès que quelqu'un va mal (`has`).
 */
import type { Answer } from "./index";
import { has } from "./je-peux";

export const IL_FAUT_SALARIE: readonly Answer[] = [
  {
    when: (a) =>
      has(a, / (?:faut|obligatoire|oblige|obligee|dois|doi|doit|devon) /, / laver (?:le |les |me |mes |no )?main /) &&
      !/ (?:client|cliente) /.test(a),
    words: [],
    text: "Avant de toucher un aliment, et après les toilettes, le cru, les œufs, les poubelles, le téléphone, une cigarette ou une pause. Au savon, trente secondes, puis séchez avec du papier jetable.",
  },
  {
    when: (a) => has(a, / (?:changer|laver) /, / torchon /, / (?:combien|quand|souvent|jour) /),
    words: [],
    text: "Au moins à chaque service, et tout de suite s'il est mouillé, sale ou s'il a touché du cru. Un torchon humide garde les microbes. Pour les mains et les plans de travail, prenez plutôt du papier jetable.",
  },
  {
    // Arrêté du 21 décembre 2009.
    when: (a) =>
      has(a, / refroidir /, / (?:combien|temp|vite|faut) /) &&
      !/ (?:frigo|friteuse|huile|vin|boisson|salle|four|chrono|a mi|trop) /.test(a),
    words: [],
    text: "De 63 à 10 °C en moins de 2 heures. Coupez en petites portions, mettez dans des bacs peu profonds, et utilisez la cellule si vous en avez une. Étiquetez, puis rangez au froid. Trop long ? Dites-le à votre responsable.",
  },
  {
    // Arrêté du 21 décembre 2009.
    when: (a) =>
      has(a, / (?:rechauffer|rechauffe|remettre en temperature) /, / (?:combien|temperature|faut|degre) /) &&
      !/ (?:salle|four|biberon) /.test(a),
    words: [],
    text: "Vite : 63 °C au cœur du plat en moins d'une heure, et une seule fois. Mesurez avec la sonde. Le bain-marie garde chaud, il ne réchauffe pas assez vite. Ce qui reste se jette.",
  },
  {
    when: (a) =>
      has(a, / (?:etiquette|etiqueter|etiquettes) /, / (?:quoi|faut|obligatoire|doi|dois) /) &&
      !/ (?:prix|allergene|client|vin|colis|viande|garder|imprimante) /.test(a),
    words: [],
    text: "Tout ce qui est ouvert, préparé ou sorti de son emballage. Écrivez le nom du produit, la date du jour et la date limite. Gardez aussi l'étiquette d'origine de la viande et du poisson : elle dit d'où ils viennent.",
  },
  {
    when: (a) => has(a, / ranger /, / (?:premier|d abord|ordre) /),
    words: [],
    text: "Le froid d'abord : surgelés, puis viande, poisson et produits frais. Le cru en bas, le prêt à manger au-dessus. Ce qui périme en premier se met devant. L'épicerie et les boissons attendent sans risque.",
  },
  {
    when: (a) => has(a, / jeter /, / (?:quoi|faut) /, / (?:service|soir|fermeture|journee) /),
    words: [],
    text: "Ce qui a été servi à table, ce qui est resté longtemps hors du froid, et ce qui dépasse sa date. Pour le reste, suivez votre responsable : étiquette et froid. Un doute sur un plat ? Demandez avant de le garder.",
  },
  {
    when: (a) => has(a, / (?:prevenir|demander|avance) /, / (?:combien|avance) /, / (?:conge|vacance) /),
    words: [],
    text: "Aucune règle unique pour votre demande : plus c'est tôt, mieux c'est, surtout pour l'été et les fêtes. Demandez dans ALTAIR, et attendez la réponse avant d'acheter un billet.",
    guide: "demander-une-absence",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:certificat|papier|justificatif|arret|mot du medecin) /,
        / (?:un|1|une) (?:seul |seule )?(?:jour|journee) /,
        / (?:faut|obligatoire|dois|doi) /,
      ),
    words: [],
    text: "Malade, oui, même un seul jour : voyez un médecin et envoyez l'arrêt en 48 heures. Sans ce papier, l'absence peut vous être reprochée. Pour un jour prévu d'avance, demandez plutôt une absence.",
    guide: "envoyer-mon-arret-maladie",
  },
  {
    when: (a) =>
      has(a, / (?:risque|risquer|arrive si|passe si) /, / (?:en retard|retard) /) &&
      !/ (?:paye|paie|salaire|regle|cotisation|client|cliente) /.test(a),
    words: [],
    text: "Une fois, en prévenant : en général une simple remarque. Le temps manqué peut ne pas être payé, mais pas plus que ce temps. Des retards répétés peuvent donner un avertissement, puis plus. Prévenez dès que vous le savez.",
    guide: "prevenir-dun-retard",
  },
  {
    // justice.fr, abandon de poste, lu le 02/01/2027.
    when: (a) =>
      has(
        a,
        / (?:risque|risquer|arrive si|passe si) /,
        / (?:vien pas|vai pas|abandon\w*|quitte|part|parti|disparai\w*) /,
      ) && !/ (?:client|cliente|livreur|arret|malade|restaurant) /.test(a),
    words: [],
    text: "Un jour sans prévenir n'est pas payé et peut donner un avertissement. Si vous ne revenez pas, une lettre vous laisse 15 jours ; ensuite c'est compté comme une démission, en général sans chômage. Malade ou en danger ? Dites-le.",
  },
  {
    // Code du travail, L1331-2 et L3251-1.
    when: (a) => has(a, / (?:risque|risquer|arrive si|passe si) /, / (?:casse|cassee|abime|abimee|renverse) /),
    words: [],
    text: "Dites-le tout de suite. Votre employeur ne peut pas retenir la casse sur votre salaire, sauf si vous l'avez fait exprès pour lui nuire. Du verre près des aliments ? On jette ce qui est autour.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:risque|risquer|arrive si|passe si) /,
        / (?:trompe|erreur) /,
        / (?:caisse|monnaie|addition|commande) /,
      ),
    words: [],
    text: "Dites-le tout de suite, avec l'heure et le montant : une erreur honnête n'est pas un vol. Votre employeur ne peut pas la retirer de votre salaire. Ne remettez pas d'argent de votre poche pour cacher l'écart.",
  },
  {
    // justice.fr, salarié étranger sans autorisation de travail, lu le 02/01/2027.
    when: (a) =>
      has(a, / (?:sans|san) (?:papier|titre de sejour|autorisation) /, / (?:travaille|travailler|travail) /) &&
      !/ (?:mon salarie|embaucher|client|contrat|test) /.test(a),
    words: [],
    text: "Votre salaire vous est dû pour tout le travail fait, même sans autorisation. C'est surtout l'employeur qui est puni. Ne montrez jamais de faux papiers : c'est un délit. Parlez-en à une association d'aide aux étrangers, c'est gratuit.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:risque|risquer|arrive si|passe si) /,
        / (?:allergie|allergene|allergique) /,
        / (?:je|j|on|oublie|servi) /,
      ),
    words: [],
    text: "Un client peut aller très mal en quelques minutes. Vous venez de vous en rendre compte ? Arrêtez l'assiette et prévenez-le, même s'il a commencé. Il gonfle, tousse ou respire mal ? Appelez le 15. Puis dites-le à votre responsable.",
    guide: "repondre-a-un-client-allergique",
  },
  {
    when: (a) =>
      has(a, / (?:obligatoire|oblige|obligee|refuser) /, / (?:mon numero|mon telephone|mon tel|mon portable) /),
    words: [],
    text: "Votre restaurant peut vous demander un numéro pour vous joindre. Il ne doit pas le donner aux clients ni à n'importe qui. Pendant vos repos, vous n'êtes pas obligé de répondre.",
  },
  {
    when: (a) =>
      has(
        a,
        / (?:obligatoire|oblige|obligee|refuser) /,
        / (?:noel|jour ferie|nouvel an|31 decembre|1er janvier|premier janvier) /,
      ),
    words: [],
    text: "Oui, si votre planning le prévoit : seul le 1er mai est un jour de repos pour tous, et même lui a des exceptions dans les restaurants. Vous avez moins de 18 ans ? Les règles changent, demandez. Un souci de famille ? Parlez-en tôt.",
  },
  {
    // Code du travail, R4624-39.
    when: (a) =>
      has(
        a,
        / (?:obligatoire|oblige|obligee|refuser) /,
        / (?:visite medicale|medecine du travail|medecin du travail) /,
      ),
    words: [],
    text: "Oui. Elle se fait pendant vos heures et elle est payée, trajet compris. Le médecin ne dit pas à votre patron ce que vous avez : seulement si vous pouvez faire ce travail. Il vous protège, dites-lui vos douleurs.",
  },
  {
    when: (a) =>
      has(a, / (?:obligatoire|oblige|obligee) /, / manger /, / (?:sur place|restaurant|resto|equipe|travail) /),
    words: [],
    text: "Non : pendant votre pause, vous faites ce que vous voulez, et vous pouvez sortir. On vous demande de rester prêt à travailler ? Alors ce temps est du travail, et il est payé.",
  },
];

export const IL_FAUT_GERANT: readonly Answer[] = [
  {
    // justice.fr, travail illégal, lu le 02/01/2027.
    when: (a) =>
      has(
        a,
        / (?:risque|risquer|arrive si|passe si) /,
        / (?:declare|declarer|au noir|sans dpae|san dpae) /,
        / (?:salarie|salariee|extra|employe|serveur|cuisinier|plongeur|quelqu un|noir) /,
      ),
    words: [],
    gerant: true,
    text: "Jusqu'à 3 ans de prison et 45 000 € d'amende, des cotisations majorées et jusqu'à 3 mois de fermeture. Et si l'un d'eux se blesse, c'est bien pire. La déclaration prend deux minutes : faites-la avant sa première heure.",
    guide: "envoyer-la-dpae",
  },
  {
    when: (a) =>
      has(a, / (?:risque|risquer|arrive si|passe si) /, / (?:releve|temperature|nettoyage|tracabilite|haccp) /),
    words: [],
    gerant: true,
    text: "Lors d'un contrôle, sans relevés, vous ne pouvez rien prouver : avertissement, mise en demeure, produits jetés, et fermeture si c'est dangereux. N'inventez jamais un chiffre : reprenez aujourd'hui, avec les vrais.",
    guide: "preparer-un-controle-dhygiene",
  },
  {
    when: (a) =>
      has(a, / (?:risque|risquer|arrive si|passe si) /, / caisse (?:\w+ )?(?:certifiee|conforme|aux norme) /),
    words: [],
    gerant: true,
    text: "Une amende, puis un délai court pour vous mettre en règle. Demandez à l'éditeur de votre caisse son certificat ou son attestation, et gardez ce papier sur place. Il ne sait pas vous le donner ? Changez de caisse.",
    guide: "ranger-les-papiers-du-restaurant",
  },
  {
    when: (a) =>
      has(a, / (?:risque|risquer|arrive si|passe si) /, / (?:licencie|licencier|vire|virer|renvoie|renvoyer) /),
    words: [],
    gerant: true,
    text: "Le salarié peut aller aux prud'hommes et obtenir des mois de salaire, plus encore s'il est protégé : grossesse, accident du travail, élu. Il faut une vraie raison, un entretien et une lettre. Voyez un conseil avant, pas après.",
  },
  {
    when: (a) => has(a, / (?:risque|risquer|arrive si|passe si) /, / (?:depasse|depasser|trop d) /, / heure /),
    words: [],
    gerant: true,
    text: "Une amende pour chaque salarié concerné, des heures à payer en retard, et un accident plus grave pour vous si la personne était épuisée. ALTAIR montre les dépassements avant de publier : corrigez-les là.",
    guide: "verifier-les-durees-de-travail",
  },
  {
    // Arrêté 83-50/A et L541-15-10 du code de l'environnement ; page d'economie.gouv.fr injoignable le 02/01/2027.
    when: (a) =>
      has(a, / obligatoire /, / (?:ticket de caisse|ticket|note) /) && !/ (?:resto|restaurant|google|avi) /.test(a),
    words: [],
    gerant: true,
    text: "Le ticket ne s'imprime plus d'office : demandez au client s'il le veut. À partir de 25 €, une note détaillée lui est due, avec la date, les plats et les prix. Votre caisse sait la faire.",
  },
  {
    when: (a) => has(a, / obligatoire /, / menu enfant /),
    words: [],
    gerant: true,
    text: "Non, aucune loi ne l'impose. Une demi-portion ou un plat simple suffit souvent à garder une famille. Si vous en proposez un, affichez son prix et ses allergènes comme pour les autres plats.",
  },
  {
    when: (a) => has(a, / obligatoire /, / (?:pointeuse|pointage|badgeuse) /),
    words: [],
    gerant: true,
    text: "Non, mais vous devez pouvoir montrer les heures faites par chacun quand l'équipe n'a pas les mêmes horaires. Sans rien d'écrit, c'est le salarié qu'on croit. La pointeuse d'ALTAIR garde cette preuve.",
    guide: "installer-la-pointeuse",
  },
  {
    when: (a) => has(a, / cdi /, / combien /, / cdd /, / (?:apre|avant|faut|obligatoire|devient) /),
    words: [],
    gerant: true,
    text: "En général, un CDD ne dépasse pas 18 mois, avec deux renouvellements au plus. Puis il faut attendre avant d'en refaire un sur le même poste. Un extra présent plus de 60 jours dans un trimestre peut demander un CDI.",
  },
  {
    // service-public.gouv.fr, aménagement des lieux de travail, lu le 30/12/2026.
    when: (a) =>
      has(
        a,
        / (?:faut|obligatoire|oblige|obligee|dois|doi|doit|devon) /,
        / vestiaire /,
        / (?:homme|femme|separe|mixte) /,
      ),
    words: [],
    gerant: true,
    text: "Oui, si votre équipe est mixte et doit se changer sur place : un pour les femmes, un pour les hommes, avec des armoires qui ferment. Pas la place ? Demandez à votre médecine du travail ce qui est acceptable.",
  },
];
