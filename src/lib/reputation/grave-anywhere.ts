import { alcoholToMinor } from "./alcohol-minor";
import { gravePartout } from "./grave-partout";

/**
 * Faits graves reconnus à n'importe quelle note, même sans « mais » (tour 79). À 4 ou 5 ★, « Très bon. Ma fille a fait une
 * réaction allergique » recevait un remerciement tout prêt : l'allergie y est le plus souvent un compliment, et la suite des
 * listes n'est lue qu'après une réserve. Ici, chaque tournure est assez précise pour ne jamais annoncer un compliment.
 * Texte en minuscules, sans accents pour l'alphabet latin.
 */
const CHILD_FR = "(?:fil(?:le|s)|enfant|ado|niece|neveu|soeur|femme|compagne|copine|amie|mere)";

const GRAVE_ANYWHERE: RegExp[] = [
  // Réaction allergique, dans toutes les langues.
  /\b(?:reaction\w* allergi\w+|allerg\w+ reaction\w*|reaccion\w* alergica\w*|reazion\w+ allergic\w+|allergische\w* rea[kc]ti\w+|reac(?:ao|oes) alergicas?|rea[kc]cj\w+ alergiczn\w+|choc allergique)\b/,
  /аллергическ\p{L}+ реакци|过敏反应|過敏反應|アレルギー(?:反応|症状|が出)|알레르기 (?:반응|증상)|رد فعل تحسسي/u,
  // Visage, gorge ou lèvres qui gonflent, souffle coupé (tour 93). « On riait à ne plus respirer » reste un compliment.
  /\b(?:throat|lips?|tongue|face|eyes?|mouth) (?:\w+ ){0,3}(?:swell\w*|swoll?en|puffed up|closed up|closing up)\b|\bswollen (?:throat|lips?|tongue|face|eyes?|mouth)\b/,
  /\b(?:gorge|levres?|langue|visage|yeux) (?:[\w']+ ){0,5}(?:gonfl|enfl)\w+|\b(?:hinch\w+ (?:\w+ )?(?:la |los |el )?(?:cara|garganta|labios|lengua|ojos)|(?:cara|garganta|labios|lengua) (?:\w+ ){0,2}hinchad\w+)\b/,
  /\b(?:gonfi\w+ (?:la |le |il |gli )?(?:gola|labbra|lingua|faccia|viso|occhi)|(?:gola|labbra|lingua|faccia|viso) (?:\w+ ){0,3}gonfi\w*|(?:garganta|labios|lingua|rosto|cara) (?:\w+ ){0,2}inchad\w+|inch(?:ou|aram)[^.!?]{0,15}(?:garganta|labios|lingua|rosto|cara))\b/,
  /\b(?:hals|rachen|lippen?|zunge|gesicht) (?:\w+ ){0,4}(?:an|zu)?(?:geschwollen|schwoll\w*)\b|\b(?:keel|lippen|tong|gezicht) (?:\w+ ){0,4}(?:opgezwollen|gezwollen|zwol\w*|dik)\b|\bspuch\w+ (?:\w+ )?(?:gardlo|twarz|usta|jezyk|wargi)\b/,
  /^(?!.*\b(?:laugh\w*|giggl\w*|laughter)\b).*\b(?:could(?:n't| not)|can(?:'t|not)|unable to|struggl\w+ to|trouble|difficulty) breath(?:e|ing)\b/s,
  /\b(?:keine luft (?:mehr )?bek\w+|bek\w+ (?:\w+ )?keine luft|geen lucht (?:\w+ )?(?:krijg\w*|kreeg\w*)|(?:krijg\w*|kreeg\w*) (?:\w+ )?geen lucht|no pod(?:ia|iamos) respirar|non riusciv\w+ (?:piu )?a respirare|nao consegui\w* respirar)\b/,
  // Personne refusée ou mal reçue pour ce qu'elle est (tour 93). « Un lieu pour des gens comme nous » reste un compliment.
  /\b(?:not|never|\w+n't|refus\w+ to) (?:\w+ ){0,2}(?:serv\w*|want\w*|welcom\w*|accept\w*|allow\w*|take|seat\w*|let|cater (?:for|to)|like|for) (?:\w+ )?(?:people|customers|guests|families|folks) like (?:us|me|you|them|him|her)\b|\bno (?:people|customers) like (?:us|me|you)\b|\b(?:people|customers|folks) like (?:us|me|you|them) (?:\w+ ){0,2}(?:not|\w+n't|elsewhere)\b/,
  /\b(?:not|\w+n't|never|refus\w+)[^.!?]{0,25}\b(?:our|your|my|their|that) kind\b(?! (?:of|words?|welcome|gesture|staff|service|waiter|server|host))|\b(?:our|your|my|their) kind (?:\w+ ){0,2}(?:not|\w+n't|never)\b/,
  /\bonly (?:\w+ )?(?:seat|serv|greet|welcom|accept|help|let)\w* (?:the )?(?:white|locals?|french|european|rich) (?:customers?|people|guests?|families|clients?|couples?|ones)\b|\b(?:white|french) (?:customers?|people|guests?|families|couples?) (?:were |got |are )?(?:\w+ )?(?:served|seated) (?:first|before)\b/,
  /\b(?:n'|ne )(?:serv|veu|voul|accept|accueil|pren|aim|laiss)\w*(?: \w+)? (?:pas|plus|jamais) (?:\w+ ){0,3}(?:gens|personnes|clients|familles) comme (?:nous|moi|vous|eux|elles?|lui|ca)\b|\b(?:gens|personnes|clients) comme (?:nous|moi|vous|eux) (?:\w+ ){0,2}(?:pas|dehors|ailleurs)\b/,
  /\bno (?:\w+ )?(?:atiend|sirv|quier|acept|admit|dej)\w+ (?:\w+ ){0,2}(?:gente|personas|clientes) como (?:nosotros|nosotras|yo|tu|vosotros|ustedes|ellos)\b|\bnon (?:\w+ )?(?:serv|vogli|vuol|accett|accolg|fanno)\w* (?:\w+ ){0,2}(?:gente|persone|clienti) come (?:noi|me|voi|loro)\b|\bnao (?:\w+ )?(?:serv|atend|quer|aceit|deix)\w* (?:\w+ ){0,2}(?:gente|pessoas|clientes) como (?:nos|eu|voces|eles)\b/,
  /\b(?:leute|menschen|gaste) wie (?:uns|mich|euch|dich|sie|wir) [^.!?]{0,35}\b(?:nicht|kein\w*|unerwunscht)\b|\b(?:nicht|kein\w*) [^.!?]{0,20}\b(?:leute|menschen|gaste) wie (?:uns|mich|euch|dich)\b|\b(?:mensen|klanten) zoals (?:wij|ons|ik|jullie) [^.!?]{0,30}\b(?:niet|geen)\b|\b(?:niet|geen) (?:\w+ ){0,3}(?:mensen|klanten) zoals (?:wij|ons|jullie)\b|\bnie (?:\w+ ){0,3}(?:ludzi|osob|klientow) takich jak\b/,
  // Toute une nuit ou plusieurs jours malade (tour 93).
  /\b(?:leave|(?:never|barely|hardly) left|stuck (?:in|on)|glued to|lived in|slept in) the (?:bathroom|toilet|loo)\b(?! (?:light|door|lights))|\bstomach (?:was |is |got )?(?:\w+ )?(?:destroyed|wrecked|in knots|in agony|upset|turned)\b|\bupset stomach\b/,
  /\bschlecht\b[^.!?]{0,15}\b(?:die ganze nacht|nachts|danach geworden)\b|\b(?:mir|uns|ihm|ihr) (?:war|ist|wurde) (?!das |der |zu |die (?!ganze))(?:(?!zu )\w+ ){0,4}(?:schlecht|ubel)\b|\bpass(?:ei|amos|ou|aram) mal\b(?! a )|\bpass(?:ei|amos|ou) (?:\w+ )?mal (?:a|toda)\b|\bstat[aoei] (?:\w+ )?mal(?:e|issimo)\b(?! accolt)|\bmisselijk\b|\bniedobrze\b/,
  // Addition au-dessus de la carte (tour 93).
  /\b(?:bill|check|total|charged) (?:\w+ ){0,3}(?:\d+|ten|twenty|thirty) ?(?:euros?|pounds?|dollars?|€|£|\$)? (?:higher|more) than (?:the |on the |our )?(?:menu|prices?|total|listed|advertised|agreed)\b|\bhigher than (?:the menu|on the menu|listed|advertised|what the menu)\b/,
  // Médecin ou dentiste après le repas, chose vivante dans le plat (tour 93). « Un médecin nous l'a conseillé » n'est pas lu.
  /\b(?:fini\w*|allee?s?|aller|parti\w*|retrouve\w*|rendez-vous|courir) (?:\w+ )?(?:chez|voir) (?:le |un |notre |mon |son )?(?:medecin|docteur|dentiste)\b|\b(?:finit\w*|andat\w*|corr\w+|dovut\w*|portat\w*) (?:\w+ ){0,2}(?:dal|dalla) (?:medico|dottore|dottoressa|dentista|guardia medica)\b/,
  /\b(?:acab\w+|fue|fui|fuimos|ir|llev\w+|par(?:ar|ou)|foi|fomos|levar) (?:\w+ ){0,2}(?:al|en el|ao|no) (?:medico|dentista)\b|\b(?:musste\w*|mussten|ging\w*) (?:\w+ ){0,3}zum (?:arzt|zahnarzt|notdienst)\b|\b(?:naar|bij) de (?:dokter|huisarts|tandarts)\b|\b(?:trafil\w*|poszedl|poszla|jecha\w*|pojecha\w*) (?:\w+ )?do (?:lekarza|dentysty|przychodni)\b/,
  /\b(?:quelque chose|une? (?:bete|bestiole)) (?:\w+ )?(?:boug|remu|gigot|grouill)\w+|\b(?:algo|qualcosa|etwas|iets|cos) (?:\w+ ){0,2}(?:mov\w+|muov\w+|mexi\w+|beweg\w*|bewoog|rusza\w*)\b(?!\S* (?:en|em|in|dentro de) (?:m[ií]|mim|me|mir|nosotros|noi)(?:[ ,.!?]|$)(?!\w))/,
  /急诊|急診|救急外来|苦しみ|苦しくな|腹痛|お腹(?:を|が)(?:壊|こわ|痛)|응급실|배탈|ألم شديد|طوارئ/,
  // Caresse d'un inconnu.
  /\b(?:(?:m'a|nous a|l'a|lui a) caress\w+|(?:me|nos|le) acaricio|(?:mi|ci|le|l') ?(?:ha )?(?:ha )?accarezzat\w+|(?:mir|meiner \w+|ihr) [^.!?]{0,30}gestreichelt|caressed (?:me|my|her)|acariciou(?:-me)?)\b/,
  // Éruption sur la peau, prix de la carte différent de l'addition, enfant photographié, alcool servi à un mineur.
  /\b(?:(?:plaques?|boutons|macchie|manchas?|flecken|vlekken) (?:rouges? |rosse |rojas )?(?:sur|su|en|por|no|am|op) (?:\w+ )?(?:tout(?:e)? |tutto |todo |ganzen |hele |mon |ma |mes )(?:\w+ )?(?:corps|visage|bras|peau|jambes|corpo|cuerpo|korper|lichaam)|(?:in|with|covered in) hives|(?:a|skin) rash|sarpullido|orticaria|urticaire|urticaria|urtikaria|ausschlag|uitslag|wysypk\w+)\b/,
  /\bprix (?:sur|de|a) la carte (?:[\w']+ ){0,3}(?:pas|differ\w+)\b|\bprice\w* on the menu (?:\w+ ){0,2}(?:not|different|wasn't|weren't|lower)\b|\bprecios? de la carta no\b|\bprezz\w+ (?:sul|del) menu non\b|\bpreise? auf der karte (?:\w+ )?(?:nicht|anders)\b|\bprijs op de kaart (?:\w+ )?(?:niet|anders)\b/,
  new RegExp(
    `\\b(?:photos?|filme?|video) (?:de |d')?(?:ma|mon|mes|nos) (?:\\w+ )?${CHILD_FR}s?\\b(?=[^.!?]{0,30}(?:sans|permission|autorisation))|\\b(?:inconnu|serveur|homme|type|client) (?:\\w+ )?(?:a pris|prenait) (?:\\w+ )?(?:photos?|video) de (?:ma|mon|mes|nos)\\b`,
  ),
  /\b(?:stranger|waiter|man|guy|customer) (?:\w+ )?(?:took|taking) (?:\w+ )?(?:photos?|pictures?|videos?) of my (?:daughter|son|kids?|children|wife|sister)\b(?! for us)/,
  /\b(?:serv|vend|donn)\w* (?:du |de l'|de la |des )(?:vin|alcool|biere|bieres|cocktails) a (?:des |un |une )?(?:ados?|adolescents?|mineure?s?|enfants?)\b/,
  /\b(?:livreur|serveur|serveuse|patron|client|videur|cuisinier|barman|inconnu|homme) (?:\w+ )?a (?:(?:bouscul|insult|humili|menac|dragu|tripot|pelot)\w+\b|(?:touch|caress|embrass)\w+ (?:m[ao]n?|mes|sa|notre|nos) )/,
  /\bplafond (?:\w+ ){0,2}tomb\w+/,
  // Personnel qui a bu.
  /\b(?:sent(?:ait|aient|ant) (?:tres |fort )?(?:l'alcool|la vinasse|la biere)|(?:smell(?:ed|ing|s|t)?|reek(?:ed|ing|s)?|stank|stunk) (?:\w+ )?(?:of|like) (?:alcohol|booze|beer|weed)|olia\w* a (?:alcohol|cerveza)|puzzava\w* di (?:alcol\w*|vino|birra)|(?:roch|stank)\w* nach (?:alkohol|bier)|cheirava\w* a (?:alcool|vinho|cerveja)|(?:rook|stonk) naar (?:alcohol|drank|bier)|(?:smierdzial|pachnial)\w* alkoholem)/,
  /пахло (?:алкоголем|перегаром)|酒臭|满身酒气|滿身酒氣|一身酒气|一身酒氣|술 ?냄새|رائحة (?:الكحول|الخمر)/,
  // Fils électriques à nu.
  /\b(?:(?:fils?|cables?|prises?) (?:electriques? )?(?:\w+ )?(?:denudee?s?|a nu|arrachee?s?)|(?:exposed|bare|live|loose) (?:electric\w* )?(?:wir(?:es?|ing)|cables?)|cables? (?:electricos? )?(?:sueltos?|pelados?)|(?:fili|cavi) (?:elettrici )?scopert\w+|offene\w* (?:strom)?kabel|losse (?:stroom)?(?:kabels?|draden)|fios? (?:eletricos? )?(?:soltos?|descarnados?)|(?:gole|wystajace) (?:kable|przewody))\b/,
  // Client en fauteuil ou handicapé laissé dehors ou porté (tour 84) ; « accessible en fauteuil » reste un compliment.
  /\b(?:pas|aucun|sans|impossible) (?:d'|de |un )?(?:acces|accessible|entrer|accueillir)\b[^.!?]{0,30}\b(?:fauteuils?|handicap\w*|pmr|mobilite reduite)\b|\b(?:fauteuil|handicap\w*|pmr)\b[^.!?]{0,40}\b(?:ne (?:passe|rentre|passait|rentrait) pas|(?:du|fallu) (?:me|le|la|nous) porter)\b/,
  /\b(?:not|no|isn't|wasn't|without) (?:\w+ )?(?:wheelchair|disabled|step-free) (?:access\w*|friendly)\b|\bcarr(?:y|ied) (?:me|him|her|my \w+) (?:up|down|in|inside|over)\b[^.!?]{0,30}\b(?:steps?|stairs|wheelchair)\b/,
  // Français
  /\bmal au (?:ventre|coeur)\b|\bmaux? d(?:e |'\s?)(?:ventre|estomac)\b|\bmal a l'estomac\b/,
  /\b(?:criait?|criaient|crie|hurlait?|hurlaient|hurle|gueulait?|gueulaient) (?:\w+ )?(?:sur|apres|contre) (?:l[ae]s? |l'|un |une |s(?:on|a|es) |nous\b|moi\b|m(?:on|a|es) )/,
  /\b(?:plongeu\w+|serveu\w+|employee?|commis|apprentie?|cuisini\w+) (?:etait |a fini )?en (?:pleurs|larmes)\b/,
  /\b(?:bouts?|morceaux?) (?:de |d')(?:gants?|pansements?|ongles?|(?:bois|ficelle|papier|carton|eponge|caoutchouc) dans)\b/,
  /\bdents? en moins\b|\bperdu une dent\b/,
  /\b(?:a|ont|s'est fait|se sont|(?:a|ont) ete) (?:frapp|gifl|cogn)\w+\b(?! a la (?:\w+ )?porte)/,
  /\bs(?:'est|e sont) (?:brule|coupe(?!\w* du monde)|electrocute)\w*\b|\bme suis (?:brule|coupe|electrocute)\w*\b/,
  /\b(?:pas|sans|aucune?) (?:de |d')?(?:sorties?|issues?) de secours\b|\b(?:sorties?|issues?) de secours (?:\w+ )?(?:bloque|ferme|encombre|condamne|verrouille)\w*/,
  /\bparce qu(?:e |')(?:(?:mon|ma|mes) \w+ |(?:je|nous|on|il|elle|ils|elles) )(?:est|sont|suis|sommes|etait|etaient|etais|etions) (?:noir|arabe|juif|juive|musulman|asiatique|chinois|africain|gay|homo|lesbienne|etranger|gros|handicap|voile)\w*/,
  /\b(?:urine|pisse|defeque|crache) (?:devant|sur|dans|contre|a cote)\b/,
  /\b(?:jamais|pas) commandee?s?\b/,
  /\brend(?:u|ait) (?:la monnaie sur )?\d+[^.!?]{0,8} (?:de moins|en moins|a la place)\b|\bmonnaie (?:erronee|fausse|manquante)\b/,
  /\b(?:viande|steak|poisson|poulet|frites?|plat|coeur|dessert) (?:\w+ ){0,3}(?:encore |toujours )(?:congele|surgele|cru|glace a coeur)e?s?\b/,
  /\b(?:alcool|biere|vin|cocktail|rhum|vodka)s? (?:alcoolise )?a (?:m(?:on|a|es)|notre|nos|des|un|une) [^.!?]{0,25}\b(?:mineure?s?|1[0-7] ans)\b/,
  /\b(?:au noir|sans papiers|non declaree?s?)\b(?=[^.!?]{0,30}$|[^.!?]{0,30}[.!?]|.{0,20}cuisine)/,
  /\bavis (?:5 etoiles|cinq etoiles|positifs?|google) (?:contre|en echange)\b|\b(?:dessert|cafe|digestif|verre|remise|boisson)\b[^.!?]{0,20}\b(?:contre|en echange d'|si (?:on|vous|je) (?:laisse|met)\w*) ?(?:un |une |des )?(?:avis|5 etoiles|cinq etoiles)\b/,
  new RegExp(`\\b(?:numero|insta\\w*|snap\\w*)(?: de telephone)? (?:a|de) (?:ma|mon|notre) (?:\\w+ )?${CHILD_FR}\\b`),
  /\b(?:on|quelqu'un|un client|un serveur) (?:\w+ )?(?:m'a|nous a|lui a) pris (?:mon|ma|notre|son|sa) (?:telephone|portable|sac|sacoche|portefeuille|porte-monnaie|casque)\b/,
  /\b(?:debite|preleve|encaisse|facture)\w* [^.!?]{0,25}\b(?:montant (?:plus eleve|superieur|different|errone|trop)|plus que (?:l'addition|le ticket|prevu)|en trop)\b/,
  // Anglais
  /\b(?:pieces?|bits?) of (?:a )?(?:gloves?|plasters?|nails?|wood|string|paper|cardboard|sponge|rubber|foil|metal|plastic|glass|shell)\b/,
  /\b(?:punch|slapp|kick|headbutt|assault)ed (?:a|the|another|one|my|our)\b/,
  /\b(?:scream|yell|shout)(?:ed|ing|s)? (?:\w+ )?at (?!the top)(?:a|an|the|his|her|their|each|one|another|staff|me|us|my|our)\b/,
  /\b(?:no|blocked|locked|chained) (?:emergency|fire) exits?\b|\b(?:emergency|fire) exits? (?:\w+ ){0,2}(?:blocked|locked|chained|shut)\b|\bdoor was chained\b/,
  /\bbecause of (?:my|our|his|her) (?:\w+(?:'s)? )?(?:colou?r|skin|race|religion|origin|accent|headscarf|hijab|disability)\b/,
  /\b(?:five|5)[ -]?stars? (?:review )?(?:for|in exchange for|to get|in return for) (?:a |some )?(?:free|discount)\b/,
  /\b(?:never ordered|had not ordered|hadn't ordered)\b[^.!?]{0,30}\b(?:bill|check|receipt)\b|\b(?:bill|check|receipt)\b[^.!?]{0,30}\b(?:(?:we|i) never (?:had|ordered|got)|(?:we|i) (?:didn't|did not|hadn't|had not) (?:order|have|had)\w*)\b/,
  /\b(?:someone|somebody|another customer) (?:took|has taken|walked off with|left with|went through|rummaged through) (?:my|our|his|her) (?:jacket|coat|bag|phone|purse|wallet|umbrella|handbag|things|belongings)\b/,
  /\bask(?:ed|ing) (?:\w+ ){0,6}for her (?:phone |mobile )?(?:number|instagram|snapchat)\b/,
  /\b(?:served|gave|brought) [^.!?]{0,40}\bnuts?\b[^.!?]{0,40}\b(?:after|although|even though|despite)\b[^.!?]{0,15}\b(?:told|said|warned|asked)\b[^.!?]{0,20}\b(?:times|twice|allerg\w*|no nuts|without)\b/,
  /\bno (?:invoice|receipt)\b|\bcash only (?:and|with) no\b/,
  /\b(?:night|day|evening|hours) (?:in|on) the (?:loo|toilet|bathroom)\b/,
  /\bstar(?:ed|ing) at (?:me|us|her|my|our) (?!food\b|plate\b|dessert\b|phone\b)/,
  /\b(?:would ?n(?:o|')t|would not|did not|didn't|refused to) let (?:me|us|him|her|my \w+|our \w+) (?:\w+ )?in\b(?! on\b)/,
  /\badded (?:about |around |over )?(?:\d+|ten|twenty|thirty)[^.!?]{0,3} ?(?:euros?|pounds?|dollars?)?[^.!?]{0,20}\b(?:to|on) (?:the|our|my) (?:card|bill|check)\b/,
  /\b(?:went|going|rummag\w+|look\w+) through (?:my|our|her|his) (?:coat|bag|handbag|purse|pockets?|things|belongings|jacket)\b/,
  /\bwaiters?\b[^.!?]{0,10}\blaughed\b|\bstaff (?:just |all )?laughed\b(?! with)/,
  // Une ligne de trop, un vêtement disparu, dans les autres langues.
  /\b(?:cobr\w+ (?:\w+ ){1,3}de mas|me falta (?:el|la|mi) (?:abrigo|bolso|movil|cartera|chaqueta)|aggiunt\w+ (?:\w+ ){1,3}mai (?:pres|ordinat)\w+|(?:kaffee|bier|wein|getrank|gericht|essen|euro) zu viel (?:berechnet|abgerechnet|kassiert))\b/,
];

/** « Aucune réaction allergique », « no emergency at all » : la négation fait de l'allergie un compliment. */
const DENIED_REACTION =
  /\b(?:pas (?:de|eu de|la moindre)|aucune|sans(?: aucune)?|zero|no|not|without|any|not an|never an|sin|ninguna|senza|nessuna|keine|ohne|sem|nenhuma|geen|zonder|bez|zadnej)(?: single)? (?:reaction\w*|allerg\w+|reaccion\w*|reazione|allergische|reacao|rea[kc]cj\w+)(?: \w+)?/g;
const DENIED_OTHER =
  /без аллергическ\p{L}+ реакц\p{L}+|(?:没有|沒有|无|無)(?:任何)?过敏反应|(?:沒有|無)(?:任何)?過敏反應|アレルギー(?:反応|症状)(?:は|も|が)?(?:な(?:く|し|い|かった)|(?:出|あり)[^。]{0,3}(?:ず|ない|なか|なく|ません))|알레르기 반응(?:이|도)? 없/gu;

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFC")
    .replace(/ł/g, "l")
    .replace(/œ/g, "oe");

/** Autres alphabets que le latin : eux seuls ont besoin du texte avec ses accents. */
const OTHER_ALPHABET = /[\u0370-\u1dff\u2e80-\ud7ff\uf900-\ufaff]/;
/**
 * Lectures d'un avis : sans accents, et tel quel s'il n'est pas écrit en alphabet latin. Relu avec ses accents, « vite éteinte »
 * n'excusait plus rien.
 */
export const readings = (text: string): string[] =>
  OTHER_ALPHABET.test(text) ? [plain(text), text.toLowerCase().normalize("NFC")] : [plain(text)];

/** Retire « no allergic reaction » d'un texte déjà en minuscules et sans accents. */
export const withoutDeniedReaction = (read: string): string => read.replace(DENIED_REACTION, " ");

/** Vrai si l'avis raconte un de ces faits, dans n'importe quelle langue et à n'importe quelle note. */
export function graveAnywhere(text: string | null | undefined): boolean {
  if (!text) return false;
  const read = withoutDeniedReaction(plain(text)).replace(DENIED_OTHER, " ");
  const raw = withoutDeniedReaction(text.toLowerCase().normalize("NFC")).replace(DENIED_OTHER, " ");
  return (
    GRAVE_ANYWHERE.some((re) => re.test(read) || re.test(raw)) ||
    alcoholToMinor(read) ||
    alcoholToMinor(raw) ||
    readings(text).some((t) => gravePartout(withoutDeniedReaction(t).replace(DENIED_OTHER, " ")))
  );
}

/**
 * Mots inquiétants qui peuvent aussi servir dans un compliment (« un verre cassé, remplacé aussitôt, service au top »). Ils ne
 * sont lus que dans une phrase sans aucun compliment : « Très bon repas. Mon sac a disparu. »
 */
const TROUBLE =
  /\b(?:(?:(?:est|sont|suis) (?:\w+ )?tombee?s?|failli tomber)(?! (?:sur (?:ce|cette|un|une|votre|le|la)\b|par hasard|amoureu\w+|sous le charme|bien|d'accord|a pic|en amour))|chut(?:e|es|er)|gliss(?:e|ee|ant\w*) (?:sur|dans)|cloques?|brulante?s? [^.!?]{0,20}(?:main|doigt|cloque|bras)|(?:nuit|soiree|journee) aux? (?:toilettes|wc)|au lieu d(?:e|es|u)|(?:nous|m'|me) (?:a |ont )?suivi\w*|(?:nous|m'|l') ?(?:a|ont) (?:traite|appele)e?s? de|(?:nous|m') ?(?:a|ont) (?:insulte|humilie|crie|hurle|ignore|oublie|bouscule|pousse|touche|fixe|mate|drague|embrasse|enferme|menti|ment|trompe)\w*|sales? (?:touristes?|etrangers?)|sans rampe|pas de rampe|(?:compte|facture|ajoute|rajoute)s? (?:\w+ ){0,2}(?:\d+|deux|trois|quatre|six|dix|douze) |s'est (?:casse|ouvert|blesse|evanoui|senti\w* mal)\w*|saigne|pompier|(?:une|la) guepe|piqure|dents?|toux|toussait|eternu\w*|sans gants|mains sales|ongles sales|poubelles? |cafards?|fievre|febriles?|nausees?|maux de|verrou|verrouillage|cles? cassee?|(?<!des )caress\w*|colle a moi|effleur\w*|a disparu|ont disparu|disparition|jamais retrouvee?s?|(?:carte|compte) (?:\w+ ){0,3}(?:utilisee?|piratee?|clonee?|videe?)|achats? inconnus?|decroch\w+|effondr\w*|ecroul\w*|elastique|epingle|aiguille|agrafe|fil de fer|(?:fumait|fume|fumaient|clope|cigarette)\b[^.!?]{0,30}\b(?:cuisine|plats?|nourriture|assiettes?)|(?:cuisinier|chef|serveur|serveuse)s? (?:qui )?(?:fumait|fumaient|fume)|crottes?|excrements?|rongeurs?|vermine|voile|hijab|foulard|kippa|accent|(?:chien|chat)s? [^.!?]{0,25}\b(?:en|la|leur) cuisine|ivres?|soule?s?|bourree?s?|drogue\w*|(?:halal|casher|kasher)(?! (?:\w+ )?respect)|odeur de (?:gaz|egout|brule|urine|pourri)|forte odeur|egouts?|refuse (?:ma|mon|mes|notre|nos|l'entree)|nous a (?:chasses?|vires?|mis dehors)|chass(?:e|es|ee|ees)|bagarre|coup de (?:poing|pied|couteau)|incendie|court-circuit|fuite|inonde\w*|sang|saign\w*|(?:gluten|cacahuetes?|noix) dans|billed for|(?:fell|fallen) (?:down|off|over)|(?:dropped|dropping) on|blisters?|scald\w*|handrail|handle left|followed (?:us|me)|instead of (?:ten|the price|\d+)|wasps?|fever|feverish|headache|vanished|disappeared|never (?:found|seen again)|(?:card|account) (?:was |got )?(?:\w+ )?(?:used|hacked|cloned|emptied)|purchases i|(?:crash|tumbl|collaps|cav)\w* (?:down|in|onto)|rubber band|needle|staple|smok(?:ing|ed)\b[^.!?]{0,20}\b(?:over|kitchen|food)|droppings?|rodents?|veil|headscarf|hijab|kosher|turned (?:\w+ ){0,3}away|kicked (?:us|me|him|her) out|dog in the kitchen|drunk|fight|blood|leak(?:ed|ing)|smell(?:ed)? of (?:gas|sewage|urine|drains)|(?:gluten|peanuts?|nuts) in)\b/;

/** Phrase de reproche à 4 ou 5 ★ : aucun compliment, et un mot inquiétant. */
export function troubleApart(text: string, praised: (sentence: string) => boolean): boolean {
  return text
    .split(/[.!?;\n]+/)
    .map((s) => withoutDeniedReaction(plain(s)))
    .some((s) => TROUBLE.test(s) && !praised(s));
}
