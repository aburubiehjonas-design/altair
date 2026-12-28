/**
 * Faits graves que les listes par langue ne connaissaient pas (tour 116, C21-280) : caméra cachée, « rentrez dans votre pays »,
 * incendie, carte bancaire copiée, travail non déclaré, personne poussée, brûlure d'un enfant. Sur 180 avis écrits pour l'essai
 * dans 12 langues, 52 recevaient une réponse toute faite. Lus dans toutes les langues et à n'importe quelle note : chaque
 * tournure est donc assez précise pour ne jamais annoncer un compliment (« le chef est en feu », « feu de bois »).
 * Texte en minuscules, sans accents pour l'alphabet latin.
 */
const any = (...parts: string[]) => new RegExp(parts.join("|"), "u");
/** Mot entier, dans tous les alphabets latins et cyrilliques. */
const w = (s: string) => `(?<!\\p{L})(?:${s})(?!\\p{L})`;
/** Quelques mots au plus, sans sortir de la phrase. */
const GAP = "[^.!?\\n]{0,30}";

const HIDDEN_CAMERA = any(
  w("cameras? (?:\\p{L}+ )?(?:cachees?|dissimulees?|espions?)|(?:hidden|secret|spy) cameras?"),
  w("camaras? (?:\\p{L}+ )?(?:ocultas?|escondidas?|espias?)|camaras? escondidas?"),
  w(
    "telecamer[ae] (?:\\p{L}+ )?(?:nascost[ae]|spia)|(?:versteckte|heimliche)n? kameras?|(?:verborgen|verstopte) cameras?",
  ),
  w("ukryt\\p{L}+ kamer\\p{L}+|kamer\\p{L}+ ukryt\\p{L}+"),
  "скрыт\\p{L}+ (?:видео)?камер|(?:隐藏|隱藏|偷拍|针孔|針孔)的?(?:摄像|攝像|摄影|攝影|监控|監視)|隠し(?:カメラ|撮り)|盗撮|몰래 ?카메라|몰카|كاميرا (?:مخفية|خفية|سرية)",
  // Une caméra, même visible, là où l'on se déshabille. En italien « camera con bagno » est une chambre.
  w(
    "(?:une|a|una|uma|eine|een) (?:(?:mini|petite|small|tiny|pequena|kleine) )?(?:camera|camara|kamera)[- ](?:dans|aux|derriere|pres|in|en|inside|behind|dentro|detras|atras|no|na|op|w|hinter|achter) (?:\\p{L}+ ){0,5}(?:toilettes?|toilets?|wc|restrooms?|bathrooms?|ladies|bano|banos|servicios|aseos?|casa de banho|banheiro|balneario|damentoilette|vestiaires?|changing room)",
  ),
  w(
    `(?:film|enregistr|recording|grab|grav)\\p{L}*${GAP}(?:toilettes|toilets?|wc|restrooms?|bathrooms?|aseos?|banos?|bagno|toilette|vestiaires?)`,
  ),
  "(?:厕所|廁所|洗手间|洗手間|卫生间|更衣室|トイレ|화장실|탈의실)[^。.]{0,10}(?:摄像头|攝影機|攝像頭|监控|カメラ|카메라)|كاميرا (?:في|داخل) (?:ال)?(?:حمام|مرحاض)",
  w("telecamera (?:nel|in|nei) (?:bagno|bagni)|kamer\\p{L} w (?:\\p{L}+ )?(?:toalecie|lazience)"),
);

/**
 * « Rentrez dans votre pays » : seulement l'ordre, ou ce que quelqu'un a dit. « Nous reviendrons avant de rentrer dans notre
 * pays » est un compliment de touriste.
 */
const GO_HOME = any(
  w(
    "(?:rentr|retourn)\\p{L}* (?:\\p{L}+ )?(?:dans (?:votre|ton|notre|mon) (?:propre )?pays|d'ou (?:vous venez|tu viens|on vient|nous venons))",
  ),
  w(
    "(?:go|going|went|gone|get) (?:back|home) to (?:(?:our|your|my) (?:own )?(?:country|countries)|where (?:we|you|i|he|she|they) (?:come|comes|came|are|were) from)",
  ),
  w("(?:vuelv|volv|vuelt|regres|larg|vay|fuer|ir)\\p{L}* (?:\\p{L}+ )?a (?:(?:vuestr|nuestr)o|tu|mi) (?:propio )?pais"),
  w(
    "(?:volt|regress)\\p{L}* (?:\\p{L}+ )?(?:para|a|ao) (?:a |o )?(?:(?:noss|voss|su|tu|minh)[ao]|meu|seu|teu) (?:terra|pais)",
  ),
  w("(?:torn|ritorn)\\p{L}* (?:\\p{L}+ )?(?:al|nel) (?:nostro|vostro|tuo|mio) paese"),
  w(
    "(?:zuruck|nach hause) in (?:unser\\p{L}*|euer|eure|dein\\p{L}*|mein\\p{L}*) (?:land|heimat)|terug (?:gaan )?naar (?:ons|je|jullie|mijn|uw) (?:eigen )?land",
  ),
  w("(?:wrac|wroc)\\p{L}* (?:\\p{L}+ )?do (?:swojego|waszego|twojego|naszego) kraju"),
  "(?:убира|возвраща|езжа|уезжа)\\p{L}*(?: \\p{L}+)? (?:в|к) (?:сво\\p{L}+|наш\\p{L}*|ваш\\p{L}*) (?:стран|родин)",
  "回(?:你们|你們|我们|我們)?自己的?(?:国家|國家)|(?:너희|너의|니네|네|우리|자기) ?나라로 돌아가",
);
/** Dessert flambé devant le client : un feu voulu. */
const FLAMBE =
  /(?<!\p{L})(?:flamb|dessert|crepe|cocktail|homard|spectac|omelette norvegienne|crema|postre|dolce|show(?!\p{L}))/u;
/** Une bougie qui s'enflamme et que l'on éteint aussitôt n'est pas un incendie. */
const CANDLE = /(?<!\p{L})(?:bougie|candle|velas?(?!\p{L})|candel|kerze|kaars|swiec)/u;
const PUT_OUT =
  /(?<!\p{L})(?:etein|put out|extinguish|blown out|apag|spent|spegn|geloscht|ausgemacht|geblust|gedoofd|zgas)/u;
/** « Avant de rentrer dans mon pays », « après être rentrés » : un moment du voyage, pas un ordre. */
const TRAVEL =
  /(?<!\p{L})(?:avant|apres|quand|lorsque|before|after|when|once|until|antes|despues|cuando|depois|quando|prima|dopo|bevor|nachdem|wenn|vor|voordat|wanneer|przed|kiedy|перед|прежде|когда|после)(?!\p{L})[^.!?\n]{0,25}$/u;
/** Quelqu'un l'a dit, crié ou écrit au client. */
const TOLD = any(
  w(
    "(?:a|ont|m'a|nous a|lui a|leur a|avait) (?:dit|crie|lance|hurle|repondu|demande|conseille)|disant|(?:told|said|says|yelled|shouted|screamed|telling|saying|asked)(?! goodbye)|dij[oe]\\p{L}*|grit(?:o|aron)|diss(?:e|eram)|mand(?:ou|aram)\\p{L}*|gritou|detto|disse|urlato|sagte\\p{L}*|gesagt|meinte\\p{L}*|schrie\\p{L}*|zei\\p{L}*|gezegd|riep\\p{L}*|powiedzi\\p{L}+|krzycz\\p{L}+|kaza\\p{L}+",
  ),
  "(?:сказал|крикнул|кричал|велел)|[叫让讓说說喊骂罵]|(?:라고|라며|래요)",
);
/** L'ordre lui-même : il n'a pas besoin d'être rapporté. */
const GO_HOME_ORDER = any(
  w("told (?:\\p{L}+ ){1,3}to go (?:back |home |back home )?to (?:his|her|their|our|my) (?:own )?country"),
  w("(?:rentrez|retournez) (?:\\p{L}+ )?dans votre pays|(?:rentre|retourne) dans ton pays"),
  w("go (?:back|home) to your (?:own )?country|sudacas?|moros? de mierda"),
  w(
    "(?:volveos|vuelvanse|vuelvete|vete|vayanse|largaos) a (?:vuestro|su|tu) pais|voltem? para (?:a )?(?:vossa|sua|tua) terra",
  ),
  w("(?:tornate|torna|tornatevene|tornatene) (?:al|nel) (?:vostro|tuo) paese"),
  w(
    "(?:geht|geh|gehen sie) (?:\\p{L}+ )?zuruck in (?:euer|eure|dein\\p{L}*|ihr\\p{L}*) (?:land|heimat)|ga (?:toch )?terug naar (?:je|jullie|uw) (?:eigen )?land",
  ),
  w("(?:wracaj|wracajcie|wynocha|wynoscie sie) do (?:swojego|siebie) (?:kraju)?"),
  "(?:убирайтесь|возвращайтесь|валите|вали|уезжайте|езжайте) (?:к себе|в свою страну|на родину)|понаехал",
  "[滚滾]回|(?:の|自分の)?国(?:に|へ)帰(?:れ|って(?:ください|くれ))|나라로 (?:돌아가라|돌아가세요|꺼져|가라)",
  "(?:ارجعوا?|عودوا|اذهبوا) ?(?:إلى|ل|على) ?(?:بلد|بلاد|وطن)",
);

/** Incendie : jamais « feu de bois », « le chef est en feu », « the kitchen is on fire tonight ». */
const FIRE = any(
  w("(?:pris|prenait|prit|prend) feu|depart d(?:e feu|'incendie)|debut d'incendie"),
  w(
    "(?:caught|catching|catches) (?:on )?fire(?! (?:in|to) (?:my|our|the) (?:mouth|taste|heart|palate))|fire (?:broke|broken) out|(?:grease|kitchen|electrical) fire",
  ),
  w(
    "se (?:incendi|prendi)\\p{L}+(?: fuego)? (?:la|el|una|un) (?:cocina|horno|campana|cortina|mesa|mantel|freidora|cable)|(?:se )?(?:declaro|hubo) un incendio",
  ),
  w("(?:pegou|pegaram|apanhou) fogo|houve um incendio|incendiou-se"),
  w("(?:ha |hanno |e )?pres[oa] fuoco|scoppiat[oa] un incendio|principio d'incendio"),
  w(
    "(?:kuche|friteuse|vorhang|tisch|ofen|kabel) (?:hat |stand )(?:\\p{L}+ )?(?:gebrannt|in flammen)|feuer ausgebrochen|(?:in|fing|fangt) (?:brand geraten|feuer(?! und flamme))|es hat gebrannt",
  ),
  w("vloog\\p{L}* (?:\\p{L}+ )?in brand|(?:brand|brandje) uitgebroken|brak brand uit"),
  w("(?:zapalil|zajel|zajal)\\p{L}* sie (?!w moich|swiat)|wybuchl pozar"),
  "загорел(?:ась|ся|ось) (?:кух|што|про|стол|скат)|(?:кух\\p{L}+|проводк\\p{L}+|штор\\p{L}+|вытяжк\\p{L}+) загорел|(?:начался|случился|был|произош[её]л) пожар",
  "[着著]火了|(?<!一)起火(?!锅|鍋)|失火|火災|火灾|火事|불이 났|불이 나|화재|(?:اندلع|شب|نشب)ت? ?(?:\\p{L}+ )?(?:حريق|النار|الحريق)",
  // Personne n'a été mis à l'abri.
  w(
    "(?:personne|nobody|no one|nadie|ninguem|nessuno|niemand|nikt)(?: (?:ne|nas|nos|ci|hat|ha|a|on))?(?: (?:uns|nous|nas|nie))? (?:evacu|evakuier|ewakuow)(?!\\p{L}* (?:the|their|his|her) (?:plate|glass))\\p{L}*",
  ),
);

const CARD =
  "(?:carte (?:bancaire|bleue|de credit)|carte|cb|card|tarjeta|cartao|carta|bancomat|karte|kreditkarte|pas|pinpas|bankpas|kaart|kart[aey])";
const CLONED = "(?:(?:ge)?clon\\p{L}+|(?:ge)?klon\\p{L}+|(?:ge)?skim\\p{L}+|pirat\\p{L}+|hack\\p{L}+|s?klonowa\\p{L}*)";
const COPIED = "(?:kopier\\p{L}+|gekopieerd|duplicad[oa]|copiad[oa]|copiat[oa]|copied|copiee?)";
const MY =
  "(?:ma|notre|sa|my|our|his|her|mi|nuestra|minha|nossa|meu|nosso|mia|nostra|meine|unsere|mijn|onze|moj[aea]?|nasz[aea]?)";
const CARD_COPIED = any(
  // « La carte, souvent copiée » parle du menu : la copie n'est lue que sur « ma » carte.
  w(`${MY} (?:\\p{L}+ )?${CARD} (?:\\p{L}+ ){0,3}(?:${CLONED}|${COPIED})`),
  w(
    `(?:carte bancaire|carte bleue|credit card|tarjeta|cartao|bancomat|kreditkarte|bankpas|pinpas) (?:\\p{L}+ ){0,3}${CLONED}`,
  ),
  w(`${CLONED} (?:la tarjeta|o cartao)`),
  w(`(?:${CLONED}|${COPIED}) (?:\\p{L}+ )?${MY} (?:\\p{L}+ )?${CARD}`),
  w(
    `(?:donnees|coordonnees|numero) (?:de (?:ma |la )?)?(?:carte|cb|bancaires?) (?:\\p{L}+ ){0,2}(?:vole|copie|utilise|pirate)\\p{L}*|card (?:details|number) (?:\\p{L}+ ){0,3}(?:stolen|used|copied|skimmed)`,
  ),
  "карт\\p{L}+ (?:\\p{L}+ ){0,2}(?:скопировал|клонировал|взломал)|(?:скопировал|клонировал|взломал)\\p{L}* (?:\\p{L}+ )?карт",
  "盗刷|盜刷|(?:カード|クレカ)[^。]{0,10}(?:スキミング|不正(?:利用|使用)|コピーされ)|스키밍|카드(?:가|를)? ?(?:복제|도용)|(?:نسخ|استنساخ|سرق)\\p{L}* (?:بيانات )?بطاق",
);

const STAFF =
  "(?:plongeu\\p{L}+|commis|apprenti\\p{L}*|serveu\\p{L}+|cuisini\\p{L}+|employe\\p{L}*|personnel|waiters?|waitress(?:es)?|dishwashers?|cooks?|staff|friegaplatos|camarer\\p{L}+|cociner\\p{L}+|lavador|empregad\\p{L}+|cozinheir\\p{L}+|lavapiatti|camerier\\p{L}+|cuoc\\p{L}+|tellerwascher\\p{L}*|kellner\\p{L}*|koche?|koks?|mitarbeiter\\p{L}*|personal|afwassers?|obers?|personeel|kelner\\p{L}*|kucharz\\p{L}*|zmywajac\\p{L}+)";
const UNDECLARED = any(
  w(
    `${STAFF}${GAP}(?:(?:pas|non) declare\\p{L}*|au noir|(?:sans|aucun|pas de) contrat(?! de)|(?:not|n't|un)[ -]?(?:\\p{L}+ )?declared|off the books|without (?:a )?contract|sin contrato|(?:trabaj\\p{L}+|cobr\\p{L}+|pag\\p{L}+) en negro|sem contrato|in nero|senza contratto|(?:arbeit\\p{L}*|bezahlt)(?: \\p{L}+)? schwarz|schwarz (?:bezahlt|arbeit\\p{L}*|beschaftigt)|ohne vertrag|zwart(?:werk\\p{L}*| betaald)|werk\\p{L}* (?:\\p{L}+ )?zwart|zonder contract|na czarno|bez umowy)`,
  ),
  w("schwarzarbeit\\p{L}*|zwartwerk\\p{L}*|travail dissimule|lavoro nero|trabajo en negro"),
  "(?:работа|трудоустро)\\p{L}* (?:\\p{L}+ )?(?:нелегально|неофициально|без (?:договора|документов))|黑工|不法就労|불법(?:으로|체류| ?취업)[^.]{0,6}|(?:يعمل|تعمل|يعملون)\\p{L}* (?:\\p{L}+ )?(?:بدون|دون|بلا) (?:عقد|أوراق|تصريح)",
);

const PUSHED = any(
  w(
    `(?:poussee?s?|bouscule\\p{L}*|plaquee?s?|jetee?s?|pushed|shoved|slammed|threw|empuj\\p{L}+|empurr\\p{L}+|spint\\p{L}+|spinton\\p{L}+|duwde\\p{L}*|geduwd|pchn\\p{L}+|popchn\\p{L}+)${GAP}(?:mur|wall|pared|parede|muro|muur|scian\\p{L}+|sol|floor|ground|suelo|chao|terra|grond|podlog\\p{L}+|ziemi\\p{L}+)`,
  ),
  w(`(?:wand|boden) (?:gestossen|geschubst|geworfen|gedruckt)|(?:stiess|schubste)${GAP}(?:wand|boden)`),
);
/** La personne poussée, jamais « la table poussée contre le mur » ni « pousser un cri ». */
const SOMEONE = any(
  w(
    "me|m'\\p{L}*|nous|us|him|her|mich|uns|mij|mnie|nas|mi|(?:ma|mon|notre|my|our|mi|nuestr[oa]|minha|meu|nossa|nosso|mia|mio|nostr[oa]|mein\\p{L}*|unser\\p{L}*|mijn|onze|moj\\p{L}*|nasz\\p{L}*) \\p{L}+",
  ),
);
const FURNITURE = any(
  w(
    "tables?|chaises?|poussettes?|cris?|portes?|chairs?|stroller|pram|buggy|door|mesas?|sillas?|carrito|puerta|cadeiras?|porta|tavol\\p{L}+|sedi[ae]|passeggino|tische?|stuhl\\p{L}*|kinderwagen|tafels?|stoel\\p{L}*|stol\\p{L}*|krzesl\\p{L}+|wozek|valises?|suitcases?|bags?|sacs?",
  ),
);
/** Déjà assez précis : une personne y est toujours nommée. */
const PUSHED_SOMEONE =
  /толкн\p{L}+ (?:меня|нас|мо\p{L}+|его|е[её])|推(?:到|倒|向)[^。]{0,4}(?:墙|牆|地)|突き飛ば|밀(?:쳤|쳐|어 넘)|دفع(?:ت|وا)? ?(?:\p{L}+ )?(?:زوج|ابن|أخت|أخ|أم|صديق)/u;

const GROPED = /(?<!\p{L})(?:об)?лапа(?:л|ли|ла|ть)(?!\p{L})|(?<!\p{L})приставал\p{L}* к (?:мо|наш|на|мне)/u;
/** Éclat de verre ou de métal dans l'assiette. */
const SHARD =
  /осколо?к\p{L}* (?:стекл|металл|пластик)|(?:стекл\p{L}+|осколо?к\p{L}*) в (?:\p{L}+ )?(?:десерт|салат|суп|тарелк|ед|блюд|напит|бокал)/u;
/** Liquide brûlant renversé sur quelqu'un. */
const SCALDED =
  /(?:滚烫|滾燙|开水|開水|热汤|熱湯|热水|熱水)[^。]{0,8}(?:洒|灑|泼|潑|倒|浇|澆)|(?:洒|灑|泼|潑)[^。]{0,8}(?:滚烫|滾燙|开水|開水)|(?:熱い|熱湯|熱々の)[^。]{0,12}(?:こぼし|こぼされ|かけられ|かかっ)/u;

const LISTS = [HIDDEN_CAMERA, GO_HOME_ORDER, CARD_COPIED, UNDECLARED, PUSHED_SOMEONE, GROPED, SHARD, SCALDED];

/** « I told everyone about this place » : c'est le client qui parle. */
const I_SAID =
  /(?<!\p{L})(?:(?:i|we) (?:have |'ve )?(?:told|said|asked)|j'ai dit|nous avons dit|(?:lo |se lo )?(?:dije|dijimos)|ho detto|abbiamo detto|ich habe [^.!?]{0,20}gesagt)(?!\p{L})/gu;

function toldToGoHome(s: string): boolean {
  const home = GO_HOME.exec(s);
  return !!home && TOLD.test(s.replace(I_SAID, " ")) && !TRAVEL.test(s.slice(0, home.index));
}

/** Vrai si l'avis raconte un de ces faits, dans n'importe quelle langue et à n'importe quelle note. */
export function gravePartout(text: string): boolean {
  if (LISTS.some((re) => re.test(text))) return true;
  return text
    .split(/[.!?;\n。！？؟]+/)
    .some(
      (s) =>
        toldToGoHome(s) ||
        (FIRE.test(s) && !FLAMBE.test(s) && !(CANDLE.test(s) && PUT_OUT.test(s))) ||
        (PUSHED.test(s) && SOMEONE.test(s) && !FURNITURE.test(s)),
    );
}
