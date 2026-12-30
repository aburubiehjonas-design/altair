/**
 * Lecture d'un document déposé (v0.797) : propose la pièce, la date du document et l'échéance quand elles sont écrites en
 * clair dans le PDF. Aucune IA, aucune donnée envoyée ailleurs. Une photo ou un scan n'est pas lu (seul le nom du fichier
 * aide). Le résultat est une proposition à confirmer : une date isolée n'est jamais prise pour une échéance.
 */
import { isCalendarDay } from "@/lib/format/date-heure";

export interface DocumentGuess {
  piece: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
}

/** Mots qui désignent une pièce (texte sans accent, en minuscules) ; l'ordre départage les ex æquo. */
const WORDS: readonly [piece: string, patterns: readonly RegExp[]][] = [
  ["kbis", [/\bk ?bis\b/, /registre du commerce et des societes/]],
  [
    "statuts",
    [
      /statuts (de la societe|constitutifs|mis a jour)/,
      /assemblee generale/,
      /decisions? de l'associee? unique/,
      /^statuts/,
    ],
  ],
  ["bail", [/bail commercial/, /\bbailleur\b/, /\bpreneur\b/]],
  ["assur", [/(?:attestation|certificat) d.?assurance/, /multirisque/, /responsabilite civile professionnelle/]],
  ["licence", [/licence (iv|4|iii|3|restaurant)\b/, /debit de boissons/, /petite licence/]],
  ["permis", [/permis d.?exploitation/]],
  ["voirie", [/droits? de voirie/, /redevance.{0,40}domaine public/]],
  ["terr", [/autorisation.{0,40}terrasse/, /occupation (temporaire )?du domaine public/, /\bterrasse\b/]],
  ["enseigne", [/\benseigne\b/]],
  ["avis", [/commission.{0,30}securite/, /proces.?verbal de visite/]],
  [
    "alarme",
    [
      /alarme incendie/,
      /\bdesenfumage\b/,
      /eclairage de securite/,
      /\bbaes\b/,
      /systeme de (?:securite|detection) incendie/,
      /declencheurs? manuels?/,
    ],
  ],
  // « À annexer au registre de sécurité » est écrit sur presque tous les rapports : ce n'est pas le registre.
  ["secu", [/(?<!\b(?:au|dans le|dans votre|sur le) )registre de securite/]],
  ["ext", [/extincteurs?/]],
  ["hotte", [/ramonage/, /degraissage/, /\bhotte\b/, /(?:nettoyage|entretien).{0,40}\bextraction\b/]],
  [
    "gaz",
    [
      /installations? (de )?gaz/,
      /appareils de cuisson/,
      /installations? thermiques/,
      /\bqualigaz\b/,
      /(?:conformite|verification|controle|entretien)[^.]{0,30}\bgaz\b/,
    ],
  ],
  ["elec", [/installations? electriques?/, /verification electrique/, /\bq18\b/]],
  ["access", [/registre public d.?accessibilite/, /accessibilite/]],
  ["ddpp", [/13984/, /denrees animales/]],
  ["hyg", [/hygiene alimentaire/, /formation.{0,30}\bhaccp\b/]],
  ["pms", [/plan de maitrise sanitaire/]],
  ["nuis", [/deratisation/, /desinsectisation/, /nuisibles/, /\brongeurs?\b/, /\b(?:blattes|cafards)\b/]],
  ["caisse", [/logiciel.{0,30}caisse/, /systeme de caisse/, /\bnf ?525\b/]],
  ["rel", [/\breleves? (?:de |des )?temperatures?\b/]],
  ["z", [/cloture de caisse/, /ticket z\b/]],
  ["compta", [/liasse fiscale/, /grand.?livre/, /\bbilan\b/, /compte de resultat/]],
  ["paie", [/bulletin de (paie|salaire)/, /declaration sociale nominative/]],
  // Tenues par le module RH ou HACCP quand il est ouvert ; sans lui, elles se déposent ici.
  ["rup", [/registre unique du personnel/]],
  ["dpae", [/declaration prealable a l'embauche/, /\bdpae\b/]],
  ["contrats", [/contrat de travail/]],
  ["titres", [/^(?:republique francaise )?(?:titre de sejour|carte de (?:sejour|resident)|autorisation de travail)\b/]],
  [
    "med",
    [
      /visite d'information et de prevention/,
      /avis d'(?:in)?aptitude/,
      /aptitude medicale/,
      /suivi individuel de l'etat de sante/,
    ],
  ],
  ["frais", [/notes? de frais/]],
  ["sacem", [/\bsacem\b/, /\bspre\b/, /compositeurs et editeurs/]],
  ["cam", [/video ?protection/, /video ?surveillance/, /registre des traitements/]],
  ["huile", [/huiles? (?:(?:alimentaires?|vegetales?|de friture|de cuisson) )?usagees?/]],
  ["bio", [/bio ?dechets?/]],
  ["duerp", [/evaluation des risques/, /\bduerp\b/]],
  ["fact", [/^facture/, /\bfacture n/]],
];

/**
 * Mots courts du nom de fichier (« bail.jpg », « assurance 2027.jpg ») : d'une photo, on ne connaît que le nom (C05-164). Dans
 * le texte d'un papier, ils seraient cités partout. L'ordre compte : une facture d'extincteurs est une facture.
 */
const NAME_WORDS: readonly [piece: string, pattern: RegExp][] = [
  ["fact", /\bfactures?\b/],
  ["assur", /\bassurances?\b|\brc pro\b/],
  ["bail", /(?<!\bcredit )\bbail\b/],
  ["statuts", /\bpv (?:d.?)?(?:ag|age|ago|assemblee)\b|\bstatuts\b/],
  ["licence", /\blicence ?[34]\b/],
  ["permis", /\bpermis (?:d.?)?exploit/],
  ["elec", /\belec\b|\belectri(?:que|cite)s?\b/],
  ["alarme", /\balarmes?\b|\beclairage secours\b/],
  ["gaz", /\bgaz\b/],
  ["hyg", /\bhaccp\b|\bformation hygiene\b/],
  ["pms", /\bpms\b/],
  ["nuis", /\brats?\b|\bcafards?\b/],
  ["duerp", /\bdocument unique\b/],
  ["rup", /\bregistre (?:unique )?(?:du )?personnel\b/],
  ["secu", /\bregistre (?:de )?securite\b/],
  ["contrats", /\bcd[id]\b/],
  ["med", /\bvisite medicale\b|\bmedecine du travail\b/],
  ["paie", /\b(?:fiches?|bulletins?) (?:de )?(?:paie|paye|salaire)\b|\bdsn\b/],
  ["caisse", /\b(?:attestation|certificat) (?:de |du )?(?:logiciel |systeme )?(?:de )?caisse\b/],
  ["z", /^z (?:de |du )?(?:caisse|\d)|\bcloture caisse\b/],
  ["compta", /\bliasse\b/],
  ["cam", /\bcameras?\b/],
  ["huile", /\bhuiles?\b(?! (?:d.?)?(?:olives?|tournesol|colza|arachide|sesame|truffes?|pepins?)\b)/],
  ["voirie", /\bvoirie\b/],
];

export const plain = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’`]/g, "'")
    .replace(/[_\s]+/g, " ")
    .toLowerCase();

const MONTHS = [
  "janvier",
  "fevrier",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "aout",
  "septembre",
  "octobre",
  "novembre",
  "decembre",
];
/** « 1er » mal lu sur une photo : « ler », « Ier », « ter », « 1° », seulement devant un mois. */
const FIRST_OF = new RegExp(String.raw`(?:\b[lit!|]|\b1 ?)(?:er|°|\*|"|')\.? ?(?=(?:${MONTHS.join("|")})\b)`, "g");
const JULY = /\bju[il1]{1,4}et (\d{4})\b/g;
/** « 8 avr. 2026 », « 08-avr-2026 » : le mois abrégé, écrit en entier (C05-175). */
const SHORT_MONTH =
  /\b(\d{1,2}(?:er)?)[ .-]{1,2}(janv?|fevr?|mar|avr|juil|jul|aou|sept?|oct|nov|dec)(?:\.[ -]?|[ -])(?=20\d{2}\b)/g;
const monthOf = (short: string) => MONTHS.find((m) => m.startsWith(short === "jul" ? "juil" : short))!;
/** Date écrite dans des cases ou avec des espaces : « 08 / 04 / 2026 », « | 08 | 04 | 2026 | ». */
const BOXED = /\b(\d{1,2}) ?([/|]) ?(\d{1,2}) ?\2 ?(20\d{2})\b/g;
/** « 28/12/2026 à 00h00 », « 31/12/2027 minuit » : l'heure écrite après une date cachait la fin de la période (C05-176). */
const HOUR_AFTER =
  /((?:[/.-]|\b[a-z]{3,9} )(?:20)?\d{2}),? (?:a )?(?:\d{1,2} ?(?:h(?:eures?)?|:) ?(?:[0-5]\d\b)?(?: ?(?:min|mn)\b)?|zero heure|minuit)(?![a-z0-9])/g;
/** Mois abrégé sans jour : « fév. 2028 ». */
const SHORT_ALONE = /\b(janv?|fevr?|avr|juil|sept?|oct|nov|dec)\.? (?=20\d{2}\b)/g;
/** Texte sans accent, avec les erreurs habituelles de la lecture d'une photo réparées dans les dates (C05-165). */
const legible = (t: string) =>
  plain(t)
    .replace(FIRST_OF, "1er ")
    .replace(JULY, "juillet $1")
    .replace(SHORT_MONTH, (_, d: string, m: string) => `${d} ${monthOf(m)} `)
    .replace(SHORT_ALONE, (_, m: string) => `${monthOf(m)} `)
    .replace(BOXED, "$1/$3/$4")
    .replace(HOUR_AFTER, "$1")
    .replace(/\bjusqu'a la date du\b/g, "jusqu'au")
    .replace(/\bcin[gd] (?=ans|mois)/g, "cinq ");

/** « 31/12/2026 », « 1er mars 2027 » ou « 31/12/26 ». Année courte : jamais avec des espaces, un téléphone y ressemblerait. */
const DATE_CORE = String.raw`(\d{1,2})(?:er)?(?:[ /.-](\d{1,2}|${MONTHS.join("|")})[ /.-](\d{4})|[/.-](\d{1,2})[/.-](\d{2}))`;
const DATE = String.raw`${DATE_CORE}(?![/.-]?\d)`;
/** Entre un mot et sa date : 40 caractères au plus, sans chiffre, sans changer de phrase ni passer à la date d'une facture. */
const GAP = String.raw`(?:(?!\. ?[a-z]|facture du )[^0-9]){0,40}`;
/** Entre les deux dates d'une période : « au », « inclus au » ou un tiret. */
const TO = "(?: (?:inclus )?au(?: ?:)? | ?[-\u2013\u2014] ?)";
/** Date d'une correspondance dont les groupes de `DATE` commencent à `at`. */
const dateOf = (m: RegExpMatchArray, at: number) =>
  !m[at] ? null : iso(m[at]!, (m[at + 1] ?? m[at + 3])!, m[at + 2] ?? `20${m[at + 4]}`);

function iso(d: string, m: string, y: string): string | null {
  const month = /^\d+$/.test(m) ? Number(m) : MONTHS.indexOf(m) + 1;
  const out = `${y}-${String(month).padStart(2, "0")}-${d.padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(out) && isCalendarDay(out) ? out : null;
}
/**
 * Première date écrite juste après un mot qui l'annonce . « Échéance : du … au … » : la
 * seconde date, sinon le début du contrat passerait pour sa fin.
 */
function dateAfter(text: string, cue: string): string | null {
  for (const m of text.matchAll(new RegExp(`(?:${cue})${GAP}(?:${DATE_CORE}${TO}${DATE}|${DATE})`, "g"))) {
    const d = dateOf(m, m[1] ? 1 : 11),
      end = m[6] ? dateOf(m, 6) : null;
    if (d) return end && end > d ? end : d;
  }
  return null;
}
/**
 * « Valable du 01/01/26 au 31/12/26 », « période de garantie : du … au … » : la fin de la période est l'échéance. Le début
 * s'écrit parfois sans année : « valable du 1er janvier au 31 décembre 2027 ».
 */
const PERIOD =
  "valable|valide|validite|garantie|periode|couverture|effet|(?:accorde|autorise|engage|embauche)e?|conclue?|saison(?: 20\\d{2})?";
function endOfPeriod(text: string): string | null {
  for (const m of text.matchAll(new RegExp(`(?:${PERIOD})${GAP}${DATE_CORE}${TO}${DATE}`, "g"))) {
    const from = dateOf(m, 1),
      to = dateOf(m, 6);
    if (from && to && from < to) return to;
  }
  const short = new RegExp(
    `(?:${PERIOD})${GAP}\\bdu \\d{1,2}(?:er)? (?:${MONTHS.join("|")}) (?:inclus )?au ${DATE}`,
    "g",
  );
  for (const m of text.matchAll(short)) {
    const to = dateOf(m, 1);
    if (to) return to;
  }
  // « Attestation valable pour l'année 2026 ».
  const year = text.match(
    /\b(?:valable|valide|validite)(?: :)?(?: (?:pour|sur|durant|pendant))?(?: toute)? (?:l'|une )?annee (20\d{2})\b/,
  );
  return year ? `${year[1]!}-12-31` : null;
}
const NEXT =
  "prochaine?s? (?:verification|visite|echeance|controle|entretien|passage|intervention|prestation|maintenance|inspection|revision|ramonage|degraissage|nettoyage|collecte|enlevement)s?";
const EXPIRY = `valable jusqu|valide jusqu|date de validite|fin de (?:validite|garantie|contrat)|date de fin|limite de validite|expire le|expiration|echeance|jusqu'au|${NEXT}|a (?:renouveler|(?:re)?verifier|(?:re)?controler|refaire|revoir) (?:le|avant|au plus tard)|(?:revue?|renouvelee?) au plus tard|expirant le|finissant le|pren(?:d|dra) fin (?:le|au)|se termin(?:e|er|era|ant) le`;
/** « Fait en double exemplaire à Paris, le … » : la signature du papier passe avant les dates qu'il cite (C05-166). */
const SIGNED = String.raw`\b(?:fait|signe)e?(?: en [a-z -]{3,30}?)? a [a-z' -]{2,30}?,? ?le|\. a [a-z' -]{2,30}, le`;
const ISSUED =
  "fait a [a-z' -]{2,30},? ?le|fait le|delivree? (?:a [a-z.' -]{2,40} )?le|date d'(?:emission|edition|etablissement)|emis le|en date du|a jour au|signee? (?:electroniquement )?le|etablie? (?:a [a-z' -]{2,30} )?le|notifiee? le|mise?s? a jour (?:le|du) |date de mise a jour|assemblee generale(?: [a-z]+){0,3} du |a la date du|visee? le|date de (?:la )?(?:depot|delivrance|signature|declaration)";

/**
 * Faute de mieux : « Date : 24/12/2026 » en tête d'une facture ou d'un contrat (C05-110). La date suit tout de suite : un champ
 * laissé vide ne prend jamais celle de la ligne d'après.
 */
const LABELLED = new RegExp(
  String.raw`\bdate(?: ?:| (?:(?:de (?:la )?)?facture|de facturation|du (?:document|contrat)) ?:?) ?(?:le )?${DATE}`,
);
function labelledDate(text: string): string | null {
  const m = text.match(LABELLED);
  return m && dateOf(m, 1);
}

/**
 * « Paris, le 12 février 2027 » seul sur sa ligne : la date d'un courrier, d'un arrêté ou d'une facture, avant celles qu'il
 * cite. Dans une phrase, ce serait une naissance ou un sinistre.
 */
const PLACED = new RegExp(
  String.raw`^(?!.*\b(?:nee?|naissance)\b)(?:\d{5} )?[a-z][a-z' -]{1,30}(?: \d{1,2})? ?, le ${DATE}\.?$`,
);
/** « Le 30 juin 2027 » seul sur sa ligne : un procès-verbal de décisions. */
const ALONE = new RegExp(String.raw`^(?:le|du|(?:seance|reunion) du) ${DATE}\.?$`);
function placedDate(text: string): string | null {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    // « Du 01/01/2026 » puis « au 31/12/2026 » : le début d'une période, pas la date du papier.
    if (line.length > 80 || /^\s*au\b/i.test(lines[i + 1] ?? "")) continue;
    const l = legible(line).trim(),
      m = l.match(PLACED) ?? l.match(ALONE);
    if (m) return dateOf(m, 1);
  }
  return null;
}

/**
 * « Prochaine visite : novembre 2027 » ou « 11/2027 » : la visite se fait dans le mois, l'échéance proposée est son dernier
 * jour. Seulement après des mots qui annoncent une échéance : ailleurs, un mois seul ne dit rien (C05-156, C05-176). « Avant
 * mars 2028 » s'arrête à la fin de février.
 */
const A_MONTH = String.raw`(?:\b(${MONTHS.join("|")}) |\b(0?[1-9]|1[0-2])/)(20\d{2})(?![/.-]?\d)`;
const NEXT_MONTH = new RegExp(String.raw`(?:${NEXT})(?:(?!\. ?[a-z])[^0-9]){0,30}?${A_MONTH}`);
const END_MONTH = new RegExp(
  String.raw`(?:\b(?:valable|valide) jusqu'|\b(?:fin|limite|date) de (?:fin de )?validite|\bexpire\b|\bexpiration\b|\ba (?:renouveler|(?:re)?verifier|(?:re)?controler|refaire|revoir)\b)[ :]{0,3}(?:(?:le|la|en|a|au|avant|plus tard|fin|de|du|mois|d'|courant) ?)*${A_MONTH}`,
);
/** `bill` : sur une facture, « expire 05/2028 » est la carte bancaire du client. */
function nextMonth(text: string, bill = false): string | null {
  const m = text.match(NEXT_MONTH) ?? (bill ? null : text.match(END_MONTH));
  if (!m) return null;
  const month = m[1] ? MONTHS.indexOf(m[1]) + 1 : Number(m[2]);
  const before = /\bavant (?:le mois (?:de |d'))?$/.test(m[0].slice(0, m[0].lastIndexOf(m[1] ?? m[2]!)));
  return new Date(Date.UTC(Number(m[3]), before ? month - 1 : month, 0)).toISOString().slice(0, 10);
}

/** Ce que le document dit être : le reste du texte cite souvent d'autres pièces (C06-135). */
const TITLE =
  /\b(?:rapport|recepisse|certificat|attestation|proces.?verbal|registre (?!du commerce)|compte.?rendu|bon d'|document unique|contrat|bail commercial|statuts|facture|extrait|bulletin)/;
/**
 * Devis, relance, quittance : ils nomment la pièce sans l'être. Le devis d'un nettoyage de hotte se rangeait comme le certificat
 * demandé au contrôle (C05-170). Le premier intitulé décide : une facture qui cite son devis reste une facture.
 */
const NOT_A_PIECE =
  /^(?:devis|proposition commerciale|(?:(?:bon|confirmation|accuse de reception) de )?(?:votre )?commande|bon de livraison|mise en demeure|(?:lettre de )?relance|rappel de paiement|quittance de loyer|releve (?:de compte|bancaire)|constat amiable)\b(?! ?:)/;
/** Le vrai intitulé après une référence (« Commande n° 55 », puis « FACTURE N° 12 »). */
const REAL_TITLE = /^(?:facture(?: ?$| n ?[°o]| du\b)|n ?[°o] (?:de )?facture)/;
function onlyNames(text: string, name: string): boolean {
  if (!text.trim()) return NOT_A_PIECE.test(name);
  const lines = text
    .split(/\r?\n/)
    .slice(0, 15)
    .map((x) => x.trim());
  const at = lines.findIndex((x) => NOT_A_PIECE.test(legible(x)));
  if (at < 0 || lines.slice(0, at).some((x) => x.length < 100 && TITLE.test(legible(x)))) return false;
  // Écrit en capitales, l'intitulé suivant est celui du papier ; en minuscules, une prestation du devis.
  return !lines
    .slice(at + 1)
    .some((x) => REAL_TITLE.test(legible(x)) || (x === x.toUpperCase() && legible(x).search(TITLE) === 0));
}
/** Matériel loué ou en crédit-bail : « bailleur » et « preneur » y sont écrits, ce n'est pas le bail du local (C05-170). */
const LEASED = /\b(?:credit.?bail|location (?:longue duree|financiere|de materiels?|d'equipements?))\b/;
const PREMISES = /\bbail commercial\b|\blocaux\b/;

/** Pièce citée la première dans un extrait. */
function firstPiece(extract: string): string | null {
  let first: { piece: string; at: number } | null = null;
  for (const [piece, patterns] of WORDS)
    for (const p of patterns) {
      const at = extract.search(p);
      if (at >= 0 && (!first || at < first.at)) first = { piece, at };
    }
  return first?.piece ?? null;
}
/** Pièce nommée juste après le mot de titre (un en-tête de société peut le précéder), sinon la première du début. */
function titlePiece(body: string): string | null {
  const at = body.slice(0, 1500).search(TITLE);
  return (at >= 0 ? firstPiece(body.slice(at, at + 120)) : null) ?? firstPiece(body.slice(0, 400));
}

/** Rapports de sécurité, passages nuisibles et enlèvements : la date qui compte est celle du contrôle, pas celle du papier (C06-134). */
const CONTROLS = new Set(["avis", "alarme", "secu", "ext", "hotte", "gaz", "elec", "nuis", "huile", "bio", "med"]);
const ACT =
  "(?:verification|visite|controle|entretien|passage|intervention|prestation|maintenance|inspection|ramonage|degraissage|nettoyage|enlevement|collecte|examen)s?";
const DONE = String.raw`\bdates?(?:\(s\))? (?:de |du |d'|des )?(?:la |l'|votre |notre )?${ACT}|\b(?:effectue|realise|verifie|controle|execute|intervenu|passe)e?s?(?: par [a-z.' -]{2,30})? (?:le|les|du)\b|\bprocede (?:au|aux|a la|a l'|a)\b|\bvisite d'information et de prevention (?:du|le)\b|\bexamen medical (?:d'[a-z]{5,12} )?du\b|\b${ACT}(?: [a-z]{5,}){0,2} (?:n ?[°o] ?\d+ )?(?:du|le)\b`;
/** « Dernière vérification : 12/03/2025 », « prochain passage le … » : ni l'une ni l'autre n'est la date du contrôle. */
const OTHER_VISIT = new RegExp(String.raw`\b(?:derni|preced|prochain)[a-z]*\b${GAP}${DATE}`, "g");
function controlDate(body: string, raw: string): string | null {
  const text = body.replace(OTHER_VISIT, " ; ");
  return (
    dateAfter(text, DONE) ??
    dateAfter(text, SIGNED) ??
    dateAfter(text, ISSUED) ??
    dateAfter(text, String.raw`\bdate ?:`) ??
    placedDate(raw)
  );
}

/**
 * Tableau : les intitulés sur une ligne (ou l'un sous l'autre), les dates en dessous. Lus à la suite, « Date de la visite,
 * Prochaine visite, 08/04/2026, 08/04/2027 » donnaient la date de la visite comme échéance : un papier neuf semblait périmé
 * (C05-174). Autant d'intitulés que de dates : chacun retrouve la sienne. Sinon les intitulés sont ignorés, rien n'est deviné.
 */
const COLUMN = new RegExp(
  String.raw`\b(?:(?:date (?:de |du |d'|des )?(?:la |l'|votre )?)?(?:${NEXT}|(?:derniere?|precedente?)s? ${ACT}|${ACT} precedente?s?)(?: le)?|dates? (?:de |du |d'|des )(?:la |l'|fin de |debut de |fin d'|debut d')?[a-z]{4,}|(?:delivre|etabli|effectue|realise|fait|signe|emis|expire|valide|valable)e?s? (?:le|depuis le|jusqu'au)|${ACT} (?:le|du)|a (?:renouveler|verifier|controler|refaire|revoir) (?:avant le|avant|au plus tard le|au plus tard|le)|expiration|echeance|effet|debut|fin|date)(?![a-z])`,
  "g",
);
const ANY_DATE = new RegExp(String.raw`(?<![\w/.-])${DATE}`, "g");
const ONLY_DATE = new RegExp(String.raw`^(?:le )?${DATE}\.?$`);
function columnsPaired(text: string): string {
  // Une ligne vide sépare souvent l'intitulé de sa valeur.
  const lines = text.split(/\r?\n/).filter((l) => l.trim()),
    plainLines = lines.map((l) => (l.length > 300 ? "" : legible(l).trim()));
  const datesOf = (l: string) => [...l.matchAll(ANY_DATE)].map((m) => m[0]);
  const labelsOf = (l: string) => (/\d{2}/.test(l) || l.length > 160 ? [] : [...l.matchAll(COLUMN)].map((m) => m[0]));
  for (let i = 1; i < lines.length; i++) {
    let dates = datesOf(plainLines[i]!),
      last = i;
    if (!dates.length) continue;
    const alone = dates.length === 1 && ONLY_DATE.test(plainLines[i]!);
    if (dates.length === 1 && !alone) continue;
    // Des dates déjà annoncées sur leur ligne (« valable du … au … ») se lisent telles quelles.
    if (!alone && (/ au /.test(plainLines[i]!) || plainLines[i]!.search(COLUMN) >= 0)) continue;
    // L'un sous l'autre : on remonte les lignes qui ne sont qu'un intitulé, on descend celles qui ne sont qu'une date.
    let first = i - 1;
    if (alone) {
      while (last + 1 < lines.length && ONLY_DATE.test(plainLines[last + 1]!)) last++;
      dates = plainLines.slice(i, last + 1).flatMap(datesOf);
      while (first > 0 && first > i - 6 && plainLines[first]!.length < 50 && labelsOf(plainLines[first - 1]!).length)
        first--;
    }
    const labels = plainLines.slice(first, i).flatMap(labelsOf);
    if (labels.length >= 2) {
      for (let k = first; k <= last; k++) lines[k] = "";
      lines[i] =
        labels.length === dates.length ? labels.map((l, k) => `${l} : ${dates[k]!}.`).join("\n") : dates.join(" ; ");
    }
    i = last;
  }
  return lines.join("\n");
}

const LIFESPAN = new RegExp(
  String.raw`\bduree de la (?:personne morale|societe)\b[^0-9]{0,40}(?:\d{2} (?:ans|annees)(?:(?!\bfaite? |\bsignee? )[^0-9]){0,90})?${DATE}(?:[^0-9]{0,40}\bjusqu'au ${DATE})?`,
  "g",
);
const SEVERAL_DAYS = new RegExp(
  String.raw`\bles \d{1,2}(?:er)?(?:, \d{1,2})* et (?=\d{1,2} (?:${MONTHS.join("|")}) \d{4})`,
  "g",
);

/**
 * « Valable dix ans », « validité : 12 mois », « autorisation délivrée pour une durée de cinq ans » : comptés depuis la date du
 * papier (C05-163). Jamais pour un contrat qui se renouvelle tout seul, ni pour la validité d'un prix ou d'un devis.
 */
const NUMBERS = ["un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const VALID_FOR = new RegExp(
  String.raw`\b(?:valable|valide|validite|autorisee?|(?:autorisation|agrement|certificat)[^.0-9]{0,40}(?:delivre|accorde|consenti)e?)(?: est)?(?: fixee?)?(?: de| a| pour| pendant)?(?: une (?:duree|periode) (?:maximale )?de)?(?: ?: ?| )(\d{1,2}|une?|${NUMBERS.join("|")}) (?:\(\d{1,2}\) )?(ans?|annees?|mois)\b(?: a (?:compter|partir) du ${DATE})?`,
);
/** « La période d'essai prendra fin le 02/02/2027 » : le contrat, lui, continue (C05-176). */
const TRIAL = new RegExp(
  String.raw`\bessai\b(?:(?!\. ?[a-z])[^0-9]){0,80}(?:\d{1,2} (?:mois|semaines?|jours?)\b(?:(?!\. ?[a-z])[^0-9]){0,60})?${DATE_CORE}(?:${TO}${DATE})?`,
  "g",
);
/** Contrôles refaits tous les ans : une durée plus longue y est celle du matériel ou d'un contrat (CA05-10). */
const YEARLY = new Set(["alarme", "ext", "hotte", "gaz", "elec", "nuis", "huile", "bio"]);
/** « Matériel garanti 2 ans », « garantie jusqu'au … » : sur un rapport ou une facture, la garantie du matériel. */
const GUARANTEE = new RegExp(
  String.raw`\bgaranti(?:e?s?)\b(?:(?!\. ?[a-z])[^0-9]){0,40}(?:${DATE_CORE}(?:${TO}${DATE})?|\d{1,2} (?:ans?|annees?|mois)\b)?`,
  "g",
);
/** Titre de séjour du salarié, agrément du centre de formation : leur fin n'est pas celle du papier (C05-166). */
const OTHERS_RIGHT = new RegExp(
  String.raw`\b(?:titre de sejour|carte de (?:sejour|resident)|agrement|recepisse prefectoral|certification)(?: (?!valable|valide|expirant)[a-z]{3,}){0,3}(?: n ?[°o]? ?[\w /-]{1,20})?,? (?:valable|valide|expirant)${GAP}${DATE}`,
  "g",
);
/** « Prochain dégraissage dans 6 mois » : compté depuis la visite (C06-481). */
const NEXT_IN = new RegExp(
  String.raw`\b(?:${NEXT})(?: a (?:prevoir|effectuer|realiser|faire))? ?:? ?(?:dans|sous|d'ici) (\d{1,2}|une?|${NUMBERS.join("|")}) (ans?|mois)\b`,
);
function endOfDuration(body: string, issuedOn: string | null, yearly: boolean): string | null {
  if (/tacite|reconduction|\bdevis\b|\boffre\b|proposition/.test(body)) return null;
  const m = (yearly ? body.match(NEXT_IN) : null) ?? body.match(VALID_FOR);
  if (!m) return null;
  // « … à compter du 14/04/2027 » : la durée part de là, pas de la signature.
  const from = dateOf(m, 3) ?? issuedOn;
  if (!from) return null;
  const n = /^\d/.test(m[1]!) ? Number(m[1]) : m[1] === "une" ? 1 : NUMBERS.indexOf(m[1]!) + 1;
  const [y, mo, d] = from.split("-").map(Number) as [number, number, number];
  const span = m[2] === "mois" ? n : n * 12;
  if (yearly && span > 12) return null;
  const months = mo - 1 + span;
  // 29 février ou 31 : le dernier jour du mois d'arrivée.
  const last = new Date(Date.UTC(y, months + 1, 0)).getUTCDate();
  return n > 0 ? new Date(Date.UTC(y, months, Math.min(d, last))).toISOString().slice(0, 10) : null;
}

/** « Récépissé du … », « Clôture du … », « Arrêté du … » en tête de ligne : la date du papier quand rien d'autre ne la donne. */
const DECREE = new RegExp(String.raw`^(?:arrete|decision) (?:municipale? )?(?:n ?[°o] ?[\w/-]+ )?du ${DATE}`);
function ownDate(piece: string | undefined, body: string, raw: string): string | null {
  if (piece === "z") return dateAfter(body, String.raw`\bcloture(?: de caisse)? (?:du|le)\b`);
  if (piece === "duerp" || piece === "pms")
    return dateAfter(
      body,
      String.raw`\b(?:(?:derniere )?mise a jour|date de (?:la )?(?:derniere )?(?:revision|mise a jour)|(?:version|revision)(?: n?[°o]? ?[\d.]{1,4})? du)\b`,
    );
  if (piece === "access") return dateAfter(body, String.raw`\battestation d.?accessibilite du\b`);
  if (piece === "licence" || piece === "ddpp") return dateAfter(body, String.raw`\b(?:recepisse|declaration) du\b`);
  if (piece !== "terr" && piece !== "enseigne" && piece !== "voirie") return null;
  for (const line of raw.split(/\r?\n/)) {
    const m = legible(line).trim().match(DECREE);
    if (m) return dateOf(m, 1);
  }
  return null;
}

/** Une période de paie ou de caisse n'est pas une échéance. */
const NEVER_EXPIRES = new Set(["paie", "z", "rel"]);
/** « Vérification du 25 au 26 août 2027 » : le dernier jour porte la date. */
const DAY_RANGE = new RegExp(String.raw`\bdu \d{1,2}(?:er)? au (?=\d{1,2} (?:${MONTHS.join("|")}) \d{4})`, "g");

/** La pièce dont les mots reviennent le plus, dans le nom du fichier puis dans le texte. */
function bestPiece(body: string, name: string): { piece: string; score: number } | null {
  const title = titlePiece(body),
    named = NAME_WORDS.find(([, p]) => p.test(name))?.[0];
  let best: { piece: string; score: number } | null = null;
  const leased = LEASED.test(body) && !PREMISES.test(body);
  for (const [piece, patterns] of WORDS) {
    if (piece === "bail" && leased) continue;
    const score = patterns.reduce(
      (a, p) => a + (p.test(name) ? 3 : 0) + (p.test(body) ? 2 : 0),
      (piece === title ? 5 : 0) + (piece === named ? 4 : 0),
    );
    if (score && (!best || score > best.score)) best = { piece, score };
  }
  return best;
}

/** La date d'établissement, cherchée là où cette pièce l'écrit. */
function issueDate(piece: string | null, body: string, text: string): string | null {
  return piece && CONTROLS.has(piece)
    ? controlDate(body, text)
    : (placedDate(text) ??
        dateAfter(body, SIGNED) ??
        dateAfter(body, ISSUED) ??
        labelledDate(body) ??
        // Accusé de réception d'une déclaration.
        dateAfter(body, "\\brecue le") ??
        ownDate(piece ?? undefined, body, text) ??
        (piece === "fact" ? dateAfter(body, String.raw`\bfacture (?:n ?[°o] ?[\w/-]+ )?du\b`) : null) ??
        // Pièce inconnue : au moins la date de la visite ou de l'intervention.
        (piece ? null : controlDate(body, text)));
}

export function guessDocument(raw: string, fileName: string): DocumentGuess {
  const text = columnsPaired(raw);
  // « 2027-05-04 », la date des logiciels : remise dans l'ordre français, sauf dans un numéro (« F-2026-12-01 »).
  const body = legible(text)
      .replace(/(?<![\w./-])(\d{4})-(\d{2})-(\d{2})(?![\w/-])/g, "$3/$2/$1")
      // Kbis et statuts : la durée de vie de la société (99 ans) n'est pas l'échéance du papier (C05-155).
      .replace(LIFESPAN, " ; ")
      // « les 3 et 4 novembre 2026 » : le dernier jour porte la date.
      .replace(SEVERAL_DAYS, "le ")
      .replace(DAY_RANGE, "du ")
      .trim(),
    name = plain(fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[-_.]+/g, " ")).trim();
  if (onlyNames(text, name)) return { piece: null, issuedOn: placedDate(text) ?? labelledDate(body), expiresOn: null };
  const best = bestPiece(body, name);
  const yearly = !!best && YEARLY.has(best.piece),
    bill = best?.piece === "fact",
    // Un bail et un contrat de travail disent leur fin en toutes lettres ; une durée y est celle d'une assurance ou d'un essai.
    counted = !best || !["fact", "bail", "contrats"].includes(best.piece);
  const about =
      best && best.piece !== "titres"
        ? (best.piece === "contrats" ? body.replace(TRIAL, " ; ") : body).replace(OTHERS_RIGHT, " ; ")
        : body,
    rights = yearly || bill ? about.replace(GUARANTEE, " ; ") : about;
  // « Prochain contrôle » d'abord : sur un rapport, l'autre date est souvent celle de l'entreprise (C05-166).
  const next = yearly ? (dateAfter(rights, NEXT) ?? nextMonth(rights)) : null;
  // Formation hygiène : « période du … au … » est celle du stage, l'attestation ne finit pas avec lui (C05-171).
  const written =
    next ??
    dateAfter(rights, EXPIRY) ??
    (best?.piece === "hyg" ? null : endOfPeriod(rights)) ??
    nextMonth(rights, bill);
  const issuedOn = issueDate(best?.piece ?? null, body, text);
  const expiresOn =
    best && NEVER_EXPIRES.has(best.piece)
      ? null
      : (written ?? (counted ? endOfDuration(rights, issuedOn, yearly) : null));
  return {
    piece: best?.piece ?? null,
    expiresOn,
    issuedOn: issuedOn && expiresOn && issuedOn > expiresOn ? null : issuedOn,
  };
}
