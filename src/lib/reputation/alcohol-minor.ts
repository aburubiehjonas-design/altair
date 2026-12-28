/**
 * Alcool servi à un mineur, raconté dans n'importe quelle langue et à n'importe quelle note (tour 114, C21-278) : le fait engage
 * le restaurant, l'avis attend toujours une personne. Les listes par langue ne connaissaient que quelques tournures : sur 65
 * phrases écrites pour l'essai, 34 recevaient une réponse toute faite.
 *
 * Trois choses doivent être dites près l'une de l'autre dans une phrase : un mineur, de l'alcool et le geste de servir ou de boire. L'âge
 * seul ne suffit pas (« on vient depuis 15 ans, la bière est bonne », « un whisky de 16 ans »).
 * Texte en minuscules, sans accents pour l'alphabet latin.
 */
const AGE = "(?<!\\d)1[0-7]";
const YEARS = "(?:ans|anos|anni|ani|years?|jahren?|jaar|lat|ar|лет|سنة|عاما?)";
const CHILD =
  "(?:fils|filles?|enfants?|ados?|jeunes?|gamine?s?|garcons?|neveu|niece|frere|soeur|son|daughter|kids?|child|boy|girl|teen\\w*|nephew|brother|sister|hij[oa]|chic[oa]|nin[oa]|joven|sobrin[oa]|filh[oa]|rapaz|menin[oa]|jovem|figli[oa]|ragazz[oa]|nipote|sohn\\w*|tochter|jungen?|madchen|kind|neffen?|nichte|zoon|dochter|jongen|meisje|minor|syn\\w*|cor[ck]\\w*|dzieck\\w*|chlop\\w*|dziewczyn\\w*|сын\\p{L}*|доч\\p{L}*|реб[её]н\\p{L}*|подрост\\p{L}*|мальчик\\p{L}*|девочк\\p{L}*|طفل\\p{L}*|لطفل|ابن\\p{L}*|بنت\\p{L}*)";
/** Un âge qui est celui d'une boisson ou d'un fromage : « 16 year old whisky ». */
const AGED_GOODS =
  "(?!\\p{L})(?![- ,]{1,2}(?:single|malt|whisk|scotch|bourbon|rh?um|ron|cognac|brandy|port|tawny|balsam|cheese|kase|kaas|gouda))";

/** Mineur sans le moindre doute : pas besoin que le geste soit dit. */
const MINOR = new RegExp(
  [
    "(?<!\\p{L})(?:a|aux?|de) (?:des |un |une )?mineure?s?(?!\\p{L})",
    "(?<!\\p{L})(?:to|for) (?:a )?minors?(?! \\p{L}*(?:issue|detail|point|problem|quibble))(?!\\p{L})",
    "(?<!\\p{L})underage",
    "(?<!\\p{L})(?:menor(?:es)? de (?:edad|idade)|a (?:um |uns |un |unos |los |las )?menores)(?!\\p{L})",
    "minorenn\\p{L}|(?<!\\p{L})(?:ai|a dei) minori(?!\\p{L})",
    "minderjahrig|minderjarig|nieletni|nezletil|mindrearig|minderarig|несовершеннолет|未成年|미성년|قاصر|للقصر",
    "(?<!\\p{L})(?:under|unter|onder|moins de|menores de) (?:16|18)(?!\\d)",
  ].join("|"),
  "gu",
);
/** Mineur désigné par son âge ou sa classe. */
const YOUNG = new RegExp(
  [
    `(?<!\\p{L})${CHILD}(?!\\p{L})[^.!?\\n\\d]{0,14}${AGE}[- ]?${YEARS}(?!\\p{L})`,
    `(?<!\\p{L})${CHILD},? (?:van|aged|age|of|von) ${AGE}(?!\\d|[.,:]\\d| ?(?:euro|€|person|people|uur))`,
    `${AGE}[- ]?${YEARS}[- ](?:old |alte\\w* )?${CHILD}(?!\\p{L})`,
    `${AGE}[- ]?(?:year[- ]?olds?|yr[- ]?olds?|yo|y/o|jahrige\\p{L}*|jarigen?|aring\\p{L}*|arige?|lat(?:ek|k|c)\\p{L}*|letni\\p{L}*|lete\\p{L}*|летн\\p{L}*|χρον\\p{L}*|yas[iı]nda\\p{L}*)${AGED_GOODS}`,
    `(?:thir|four|fif|six|seven)teen[- ]year[- ]old${AGED_GOODS}`,
    `(?<!\\p{L})${CHILD} de (?:treize|quatorze|quinze|seize|dix[- ]sept) ans`,
    "quinceaneros?(?!\\p{L})|(?:tredic|quattordic|quindic|sedic|diciassett)enn[ei]",
    "(?:dreizehn|vierzehn|funfzehn|sechzehn|siebzehn)jahrige|(?:dertien|veertien|vijftien|zestien|zeventien)jarige",
    "(?:trzyna|czterna|pietna|szesna|siedemna)\\p{L}{2,5}(?:latek|latk\\p{L}+|letni\\p{L}*)",
    "(?:трина|четырна|пятна|шестна|семна)дцатилетн",
    "(?:1[0-7]|十[一二三四五六七]?) ?[岁歲歳]|1[0-7] ?살|高中生|初中生|國中生|高校生|中学生|고등학생|중학생",
    "(?<!\\p{L})(?:lyceen(?:ne)?s?|collegien(?:ne)?s?|teenagers?|teens|adolescente?n?s?|ados|jugendlichen?|tieners?|nastolat\\p{L}+|подростк\\p{L}+)(?!\\p{L})",
  ].join("|"),
  "gu",
);
const ALCOHOL =
  /(?<!\p{L})(?:alcoo?l|alcohol|alkohol|alkol|αλκοολ|алкогол|bieres?(?!\p{L})|beers?(?!\p{L})|cerve[zj]a|birr[ae](?!\p{L})|biraz?(?!\p{L})|bier(?!\p{L})|bere (?:unui|unei)|piw[aoe]|piwo|piv[aoe](?!\p{L})|ol(?!\p{L})|øl(?!\p{L})|пив[аоу]|μπ[υι]ρ|wines?(?!\p{L})|vins?(?!\p{L})|vin[oh]o?(?!\p{L})|wein(?!\p{L})|wijn|win[ao](?!\p{L})|вин[аоу](?!\p{L})|κρασι|[vw]odk|водк|whisk|rh?um(?!\p{L})|gin(?!\p{L})|tequila|spritz|cocktail|mojito|pina colada|daiquiri|negroni|cosmopolitan|cuba libre|gin[- ]tonic|kir(?!\p{L})|pastis|ricard|cidres?(?!\p{L})|liqueur|digestif|caipirinh|sangria|champagne|prosecco|schnaps|snaps|sake(?!\p{L}))|酒|ビール|ワイン|맥주|소주|와인|(?:^| )술|بير[ةه]|خمر|كحول|نبيذ/u;
const NO_ALCOHOL =
  /(?:\p{L}{1,15} )?(?:sans alcool|alcohol[- ]?free|non[- ]?alcoholic|virgin|sin alcohol|senza alcol|analcolic\p{L}*|sem alcool|alkoholfrei\p{L}*|alcoholvrij\p{L}*|bezalkoholow\p{L}*|безалкогольн\p{L}*)(?: \p{L}+)?|(?:无|無)酒精\p{L}{0,3}|ノンアルコール\p{L}{0,4}|무알코올 ?\p{L}{0,3}/gu;
/** Servir, vendre, donner, verser, recevoir, boire. « Got » et « had » sont trop courants : « my son got a burger, I had a beer ». */
const SERVED =
  /(?<!\p{L})(?:serv|serw|boi(?:re|t|vent|vai(?:t|ent))(?!\p{L})|bu(?:es?|s)?(?!\p{L})|drink|drank|drunk(?!\p{L})|beb(?:en|e|iendo|endo|ia|iam)(?!\p{L})|bev(?:ono|uto|eva|evano)|trink|trank|getrunken|donn|offert|vend|verse|(?:a|ont) (?:eu|recu)(?!\p{L})|g[ai]ve|giving|sold|sell|pour|hand|sirv|dier|dio(?!\p{L})|pus(?:o|ier)|bebi|deu(?!\p{L})|deram|receb|dat[oaie]?(?!\p{L})|hanno dato|ricev|gab(?!\p{L})|gaben|gegeben|verkauf|bekam|bekommen|(?:aus|ein)geschenk|schenk|geschonk|gaf(?!\p{L})|gaven|gegeven|kreeg|kregen|verko|poda|dal[aiy]?(?!\p{L})|dosta|sprzeda|prodal|nal[aei]|gav(?!\p{L})|sald|fick(?!\p{L})|solgte|verdi|satt|vandut|пода|нали|дал|прод|принес|εδωσ|σερβ|πουλ|قدم|باع|أعط|اعط|سقو)|[给給卖賣喝倒出売飲]|提供|줬|주[었는고]|팔|마[시셨]/u;

/** Mots lus de part et d'autre du mineur, sans sortir de la phrase. */
const AROUND = 80;

export function alcoholToMinor(text: string): boolean {
  const t = text.replace(NO_ALCOHOL, " ");
  const near = (re: RegExp, needsGesture: boolean) => {
    for (const m of t.matchAll(re)) {
      const before = t
          .slice(Math.max(0, m.index - AROUND), m.index)
          .split(/[.!?。！？؟\n]/)
          .at(-1)!,
        after = t.slice(m.index + m[0].length, m.index + m[0].length + AROUND).split(/[.!?。！？؟\n]/)[0]!;
      const said = `${before} … ${after}`;
      if (ALCOHOL.test(said) && (!needsGesture || SERVED.test(said))) return true;
    }
    return false;
  };
  return near(MINOR, false) || near(YOUNG, true);
}
