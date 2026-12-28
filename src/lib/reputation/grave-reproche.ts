/**
 * Faits graves jamais essayés avant le tour 117 (C21-281) : numéro du client utilisé par un serveur, pain resservi, seringue,
 * gaz, couteau sorti, allaitement interdit, produit ménager dans l'eau, décès, salariés impayés, vêtement ou voiture abîmés…
 * Sur 150 avis écrits pour l'essai en 5 langues, 100 n'étaient pas reconnus ; un avis étranger recevait alors une réponse
 * toute faite. À 1 à 3 ★ tout le texte est lu ; à 4 ou 5 ★, seulement les phrases sans aucun compliment.
 * Texte en minuscules, sans accents pour l'alphabet latin.
 */
const any = (...parts: string[]) => new RegExp(parts.join("|"), "u");
const w = (s: string) => `(?<!\\p{L})(?:${s})(?!\\p{L})`;
/** Quelques mots, sans sortir de la phrase. */
const GAP = "[^.!?\\n]{0,40}";
const NEAR = "[^.!?\\n]{0,18}";
const ASIAN = "[^。.!?！？\\n]{0,14}";

/** Allaiter n'est un reproche que si quelqu'un l'a refusé. */
const FEED =
  "(?:allait\\p{L}+|breast ?-?feed\\p{L}*|breast-?fed|nursing (?:my|her)|dar(?:le)? (?:el )?pecho|amament\\p{L}+|amamant\\p{L}+|allatt\\p{L}+|(?<!(?:hunger|durst)(?: \\p{L}+)? )stillen|borstvoeding|karmi\\p{L}* piersia|karmien\\p{L}* piersia)";
const REFUSED =
  "(?:interdi\\p{L}*|refus\\p{L}*|empech\\p{L}*|demande d'\\p{L}+|dehors|cacher|couvrir|told|couldn't|could not|not allowed|stop|cover up|prohib\\p{L}+|proib\\p{L}+|vietat\\p{L}*|verboten|nicht|niet|verbod\\p{L}*|zabroni\\p{L}*|zakaz\\p{L}*|no (?:me|nos) dej\\p{L}+|non (?:\\p{L}+ )?potevo)";

const PORK = "(?:porc|pork|bacon|cerdo|jamon|porco|maiale|prosciutto|schwein\\p{L}*|varken\\p{L}*|wieprzowin\\p{L}*)";
const SERVE =
  "(?:serv\\p{L}*|gave|given|got|brought|sirvi\\p{L}+|pusi\\p{L}+|dieron|deram|puseram|dato|portato|messo|bekam\\p{L}*|gab(?:en)?|kreg\\p{L}*|gaf|gaven|poda\\p{L}+|donne|apporte|mis|eu)";
/** Religion ou régime annoncé : « porc trop cuit alors que saignant demandé » est une affaire de cuisson. */
const NO_PORK =
  "(?:musulman\\p{L}*|muslim\\p{L}*|moslim\\p{L}*|muzulman\\p{L}*|jewish|juifs?|juives?|halal|kosher|casher|(?:sans|pas de|without|no|sin|sem|senza|kein|ohne|geen|zonder|bez) (?:porc|pork|cerdo|porco|maiale|schwein\\p{L}*|varken\\p{L}*|wieprzowin\\p{L}*)|(?:mange\\p{L}*|manger) (?:pas|jamais)|(?:don't|do not|can't|cannot|never) eat|no com\\p{L}+|nao com\\p{L}+|non (?:\\p{L}+ )?mangi\\p{L}+|(?:esse|essen|eet|eten) (?:\\p{L}+ )?(?:kein|nicht|geen|niet)|nie (?:jem|jemy))";
/** Deux personnes du même sexe à qui l'on reproche un geste tendre. */
const HOLDING =
  "(?:(?:ten(?:ir|ait|aient|ions|ant|ez)|tiennent|donn(?:er|ait|aient|ions|ant)) (?:par )?la main|main dans la main|holding hands|hold hands|held hands|hand in hand|(?:dar|darnos|cogid\\p{L}+|agarrad\\p{L}+) (?:de )?(?:la|las) manos?|maos dadas|per mano|mano nella mano|handchen|hande (?:zu )?halten|hand in hand|handen vast\\p{L}*|za rece)";
const TWO =
  "(?:deux (?:hommes|femmes)|two (?:men|women)|dos (?:hombres|mujeres)|dois homens|duas mulheres|due (?:uomini|donne)|zwei (?:manner|frauen)|twee (?:mannen|vrouwen)|dwoch mezczyzn|dwie kobiety)";

/** Produit ménager : grave dans un verre ou une assiette, pas dans des toilettes désinfectées. */
const CLEANER =
  "(?:javel|detergent|produit (?:nettoyant|menager|d'entretien|vaisselle)|lessive|bleach(?!ed)|cleaning (?:product|fluid|chemical|agent)s?|disinfectant|dish ?soap|lejia|lixivia|detergente|candeggina|putzmittel|reinigungsmittel|spulmittel|bleichmittel|schoonmaakmiddel|bleekmiddel|afwasmiddel|wybielacz\\p{L}*|plyn\\p{L}* do (?:mycia|naczyn)|detergent\\p{L}*)";
const SWALLOWED =
  "(?:eau|salades?|viandes?|poissons?|pain|desserts?|sauces?|pates|riz|frites|salad|meat|fish|bread|pasta|rice|fries|chicken|ensalada|carne|pescado|pan|arroz|salada|peixe|pao|molho|insalata|pesce|pane|riso|salat|fleisch|fisch|brot|nudeln|sosse|reis|vlees|vis|brood|saus|rijst|salat\\p{L}+|mies\\p{L}+|ryb\\p{L}+|chleb\\p{L}*|ryz\\p{L}*|verres?|carafe|assiette|plat|boisson|cafe|gout|soupe|bu|bouche|water|glass(?:es)?|drinks?|plate|food|coffee|tast\\p{L}*|soup|drank|agua|vasos?|plato|bebida|comida|sab(?:e|ia|or)|copo|prato|acqua|bicchiere|piatto|sap(?:eva|ore)|wasser|glas|glaser|teller|essen|getrank|schmeckt\\p{L}*|water|bord|smaakte|wod\\p{L}+|szklan\\p{L}+|talerz\\p{L}*|smak\\p{L}*)";

const LISTS: RegExp[] = [
  // Coordonnées du client utilisées par le personnel.
  any(
    w(
      `(?:mon|notre|son|ma|sa) (?:\\p{L}+ )?(?:numero|telephone)${GAP}(?:reservation|resa)${GAP}(?:ecri|appel|contact|messag|harcel)\\p{L}*`,
    ),
    w(
      `(?:my|her) (?:phone )?number${GAP}(?:text\\p{L}*|messag\\p{L}*|calling|contact\\p{L}*|whatsapp\\p{L}*)|(?:keeps|kept) (?:texting|messaging|calling) (?:me|her)`,
    ),
    w(
      `(?:mi|nuestro|mio|nostro|meu|nosso|su|suo) (?:\\p{L}+ )?(?:numero|telefono|telefone)${GAP}(?:reserva|prenotazione)${GAP}(?:escrib|escrev|llam|lig|mand|scriv|chiam|contat|contact)\\p{L}*`,
    ),
    w(
      `(?:nummer|numer)${GAP}(?:reservi?er|rezerwac)\\p{L}*${GAP}(?:schreib|schrieb|ruft|appt|stuur|belt|pisz|dzwon)\\p{L}*`,
    ),
    `(?:номер|телефон)${GAP}брон\\p{L}+${GAP}(?:пиш|звон)|(?:预订|預訂|订位|訂位|予約)${ASIAN}(?:电话|電話|号码|號碼|番号)${ASIAN}(?:发|發|联系|聯繫|骚扰|騷擾|連絡|メッセージ|LINE|line)|예약${ASIAN}번호${ASIAN}(?:연락|문자)|رقمي من الحجز`,
  ),
  // Photo publiée sans accord.
  any(
    w(
      `(?:photos?|video|image|picture|foto|fotos|fotografia|zdjeci\\p{L}+)${GAP}(?:sans (?:\\p{L}+ )?(?:accord|autorisation|permission|consentement)|without (?:\\p{L}+ )?(?:consent|permission|asking)|sin (?:\\p{L}+ )?(?:permiso|consentimiento|autorizacion)|sem (?:\\p{L}+ )?(?:autorizacao|permissao|consentimento)|senza (?:\\p{L}+ )?(?:permesso|consenso|autorizzazione)|ohne (?:\\p{L}+ )?(?:erlaubnis|einwilligung|zustimmung)|zonder (?:\\p{L}+ )?toestemming|bez (?:\\p{L}+ )?zgody)`,
    ),
    `фото${GAP}без (?:\\p{L}+ )?(?:разрешени|согласи)|(?:照片|写真|사진)${ASIAN}(?:未经|未經|没经过|無断|勝手|허락 없이|동의 없이)|(?:未经|未經|無断|勝手に|허락 없이|동의 없이)${ASIAN}(?:照片|写真|사진)|صور\\p{L}*${GAP}(?:بدون|دون) (?:إذن|موافق)`,
  ),
  // Nourriture d'une autre table resservie.
  any(
    w(
      `(?:resserv|reutilis)\\p{L}*${GAP}(?:restes?|autres? (?:tables?|clients?|assiettes?))|(?:remett|remi[st])\\p{L}*${GAP}(?:marmite|casserole)`,
    ),
    w(
      `(?:reus|re-us|re-serv|recycl)(?:e|es|ed|ing)?${GAP}(?:bread|leftovers?|other (?:tables?|customers?|guests?)|previous (?:table|customers?|guests?))|leftovers?${GAP}(?:(?:back )?in(?:to)? the pot|other tables?)`,
    ),
    w(
      `(?:reutili[sz]|riutilizz|reaprovech|ricicl|recicl|vuelven a servir|volver a servir|voltam a servir)\\p{L}*${GAP}(?:pan|pao|pane|sobras|restos|avanz\\p{L}+|otras mesas|outras mesas|altri tavoli)|(?:devolv|volt|rimett)\\p{L}*${GAP}(?:olla|panela|pentola)`,
    ),
    w(
      `(?:brot|brood|essensreste|reste|restjes|etensresten|chleb|resztki)${GAP}(?:wieder (?:serviert|verwendet)|zuruck in|anderen? tisch\\p{L}*|andere tafels?|terug in|hergebruik\\p{L}*|opnieuw|innych stolik\\p{L}+|z powrotem|ponownie)|von anderen tischen${GAP}(?:serviert|verwendet)|van andere tafels`,
    ),
    `(?:хлеб|объедк|остатк)\\p{L}*${GAP}(?:друг\\p{L}+ стол|обратно|снова пода|повторно)|(?:别桌|別桌|其他桌|别人|別人|客人)${ASIAN}(?:剩|吃过|吃過)|(?:使い回|使いまわ)|(?:반찬|빵|음식)[^.]{0,10}재사용|재탕|بقايا[^.!?]{0,30}(?:مرة أخرى|طاولات|القدر)`,
  ),
  // Mobilier qui cède, doigts coincés, étouffement, morsure.
  any(
    w(`(?:chaise|banquette|tabouret|siege)${NEAR}(?:casse|cede|effondr|ecroul|brise|lache)\\p{L}*`),
    w(
      `(?:chair|bench|stool|seat|shelf|ceiling)${NEAR}(?:collaps|broke|snapp|gave way)\\p{L}*|(?:shelf|ceiling|chair)${NEAR}fell (?:on|down|apart|over)`,
    ),
    w(
      `(?:silla|taburete|banco|cadeira|sedia|sgabello|panca)${NEAR}(?:se rompio|se partio|partiu|cedeu|quebrou|si e rotta|si e rotto|ha ceduto)`,
    ),
    w(
      `(?:stuhl|bank|hocker)${NEAR}(?:zusammen|gebrochen|kaputt)\\p{L}*|(?:stoel|kruk|bank)${NEAR}(?:bezweek|zakte|brak|instort)\\p{L}*|krzesl\\p{L}+${NEAR}(?:zlama|zalama|rozpad)\\p{L}*`,
    ),
    w(
      `(?:doigts?|fingers?(?! food)|dedos?|dita|vingers?|palc\\p{L}+|palec)${GAP}(?:coince|ecrase|pincee|slammed|crushed|trapped|caught|pill|ental|schiacci|eingeklemmt|geklemd|klem|przycie|przytrzas)\\p{L}*`,
    ),
    w(
      `(?:porte|door|puerta|porta|tur|deur|drzwi)${GAP}(?:doigts?|fingers?(?! food)|dedos?|dita|vingers?|palc\\p{L}+)|(?:pillo|entalou|entalaram)${GAP}dedos?`,
    ),
    w(
      `(?:etouffee?s?(?!-)|chok(?:e|ed|ing)|(?:atragant|engasg|verschluckt|zakrztus|udlawi|zadlawi)\\p{L}*|(?:si e|ha) strozzat[oa]|soffocat[oa]|erstick(?:t|te|en)|gestikt|verslikt(?:e)?)`,
    ),
    w(
      `dog${GAP}(?:bitten|bit (?:me|my|our|him|her|a))|hond${GAP}beet|(?:chien|perro|cao|cachorro|cane|hund|hond|pies)${GAP}(?:mordu|morsure|mordio|mordeu|morso|gebissen|biss|gebeten|ugryz\\p{L}+|pogryz\\p{L}+)`,
    ),
    `(?:стул|скамь|кресл)\\p{L}*${NEAR}(?:слома|развали)|(?:пальц\\p{L}+)${GAP}(?:прищем|придав|двер)|(?:двер\\p{L}+)${GAP}пальц|подавил(?:ся|ась)|собак\\p{L}*${GAP}(?:укус|покус)|椅子${ASIAN}(?:塌|断|斷|坏|壞|壊れ|折れ)|(?:夹到|夾到|夹伤|夾傷|挟まれ|挟んだ)|噎|窒息|のど(?:に|を)詰ま|喉に詰ま|犬に(?:噛|咬)|狗${ASIAN}咬|의자${ASIAN}(?:부러|부서|무너)|손가락${ASIAN}(?:끼|찧)|질식|목에 걸|개(?:한테|에게) 물|개가 (?:\\p{L}+ )?물었`,
    `(?:انكسر|تحطم)\\p{L}* الكرسي|الكرسي (?:انكسر|تحطم)|أصابع[^.!?]{0,30}الباب|الباب[^.!?]{0,30}أصابع|اختنق|كلب[^.!?]{0,20}عض|عض\\p{L}* (?:ال)?كلب`,
  ),
  // Gaz, égouts, seringue, sang, produit ménager.
  any(
    w(
      `(?:odeur|fuite|sentait|smell\\p{L}*|leak\\p{L}*|olor|olia|fuga|cheir\\p{L}*|odore|puzza\\p{L}*|perdita|rook|zapach\\p{L}*|smierdzi\\p{L}*|pachni\\p{L}*) (?:\\p{L}+ ){0,3}(?:gaz|gazu|gas)(?! (?:stove|station|grill|naturale))`,
    ),
    w(`(?:gasgeruch|gaslucht|gasleck|gaslek|nach gas|ulatnia\\p{L}* sie gaz|carbon monoxide|monoxyde de carbone)`),
    w(
      `(?:egouts?|sewage|sewer|alcantarill\\p{L}+|cloaca|esgotos?|fogn\\p{L}+|kanalisation|abwasser|riool\\p{L}*|rioler\\p{L}*|kanalizacj\\p{L}+|szamb\\p{L}+|sciek\\p{L}*)`,
    ),
    w(
      "(?:seringues?|syringes?|jeringuillas?|jeringas?|seringas?|siring[ahe]+|spritzen?(?= (?:lag|auf|in|im|gefunden))|injectienaald\\p{L}*|injectiespuit\\p{L}*|strzykawk\\p{L}+)",
    ),
    w(`(?:lag|liegt|gefunden)${GAP}(?:eine )?spritzen?`),
    w(
      `(?<!boudin (?:\\p{L}+ )?au )(?:sang|blood|sangre|sangue|blut|bloed|krew|krwi)${NEAR}(?:assiette|verre|nappe|couverts?|plates?|glass|cutlery|napkin|tablecloth|plato|vaso|mantel|prato|copo|piatto|bicchiere|tovaglia|teller|glas|besteck|bord|bestek|talerz\\p{L}*|szklan\\p{L}+)`,
    ),
    w(`(?:teller|glas|bord|besteck|talerz\\p{L}*)${GAP}(?:blut|bloed|krew)`),
    w(`${CLEANER}${GAP}${SWALLOWED}|${SWALLOWED}${GAP}${CLEANER}`),
    `(?:пахло|запах|утечк)\\p{L}* (?:\\p{L}+ )?газ(?:а|ом|у)?(?!\\p{L})|канализаци|сточн\\p{L}+ вод|шприц|кров\\p{L}+ на (?:\\p{L}+ )?(?:тарел|скатер|бокал|прибор)|(?:моющ|чистящ)\\p{L}+ средств|хлорк|отбеливател|(?:煤气|煤氣|燃气|瓦斯)${ASIAN}(?:味|漏)|ガス(?:臭|の臭|のにおい|の匂い|漏れ)|가스 ?(?:냄새|누출)|رائحة (?:ال)?غاز|تسرب[^.]{0,10}غاز|下水道|污水|하수구|مجاري|针头|針頭|针筒|注射器|주사기|حقنة|血(?:迹|跡|が付|がつ)|(?:盘子|盤子|杯子|皿|グラス)${ASIAN}血|(?:접시|컵|잔)${ASIAN}(?<!커)피가 (?:묻|있)|دم على|洗洁精|洗潔精|漂白|洗剤|세제|표백|مبيض|مواد (?:ال)?تنظيف|منظف في`,
  ),
  // Arme, drogue.
  any(
    w(
      `(?:sorti|sortait|brandi|pulled|pulling|waving|saco|sacaba|puxou|tirou|tirato fuori|estratto|zog|zuckte|gezogen|trok|wyciagn\\p{L}+)${NEAR}(?:couteau|arme|pistolet|knife|gun|weapon|cuchillo|navaja|pistola|arma|faca|coltello|messer|waffe|wapen|noz)|(?:zog|trok) (?:\\p{L}+ )?mes`,
    ),
    w(
      `(?:messer|waffe|mes|pistole)${NEAR}(?:gezogen|gezuckt|bedroh\\p{L}*|getrokken)|(?:knife|gun|weapon) (?:out|drawn)`,
    ),
    w(
      `(?:se drogu\\p{L}*|drogu(?:es?|ait|aient|ent)|dealer\\p{L}*|drug deal\\p{L}*|(?:doing|taking|selling|snorting|using) (?:\\p{L}+ )?drugs|(?:doing|snorting) coke|coca[ií]n[ae]|cocaine|kokain|cocaina|kokain\\p{L}*|drogan|drogaban|drogando|drogam|drogano|drogavano|drogen|drugs (?:gebruik\\p{L}*|verkoop\\p{L}*|deal\\p{L}*)|narkotyk\\p{L}*)`,
    ),
    `достал\\p{L}* (?:\\p{L}+ )?(?:нож|пистолет|оружи)|наркот|кокаин|(?:拿出|掏出|亮出)${ASIAN}(?:刀|枪|槍)|吸毒|毒品|(?:ナイフ|包丁|刃物)${ASIAN}(?:出|振り)|麻薬|覚醒剤|칼을 (?:꺼|들|뽑)|마약|(?:أخرج|سحب|أشهر)[^.!?]{0,15}(?:سكين|مسدس|سلاح)|مخدرات`,
  ),
  // Mère, grossesse, régime religieux ignoré, couple de même sexe.
  any(
    w(`${FEED}${GAP}${REFUSED}|${REFUSED}${GAP}${FEED}`),
    w(
      `(?:enceinte|pregnant|embarazada|gravida|incinta|schwanger\\p{L}*|zwanger\\p{L}*|ciaz\\p{L}+|ciezarn\\p{L}+)${GAP}(?:malgre|crue?|despite|raw|unpasteurised|unpasteurized|refus\\p{L}*|debout|crud[oa]|cru|a pesar|pese|apesar|nonostante|trotz|rohe?[nrs]?|ondanks|rauwe?|surow\\p{L}+|mimo)`,
    ),
    w(
      `${SERVE}${GAP}${PORK}${GAP}${NO_PORK}|${PORK}${NEAR}${SERVE}${GAP}${NO_PORK}|${NO_PORK}${GAP}(?:servi\\p{L}*|served|gave|given|sirvi\\p{L}+|dieron|deram|dato|portato|bekam\\p{L}*|serviert|kreg\\p{L}*|poda\\p{L}+)${NEAR}${PORK}`,
    ),
    w(
      `${HOLDING}${GAP}${TWO}|${TWO}${GAP}${HOLDING}|(?:gay|lesbian|same[- ]sex) couple${GAP}(?:refus|ask|told|stop|leave|kiss)\\p{L}*`,
    ),
    `корм\\p{L}+ (?:\\p{L}+ )?грудью|беременн${GAP}(?:сыр|несмотря|отказ)|свинин\\p{L}*${GAP}(?:хотя|сказал|предупре|мусульман)|(?:двое|два) мужчин|(?:母乳|喂奶|餵奶|授乳|수유)[^。.!?]{0,14}(?:不让|不讓|不能|禁|断ら|やめ|못|금지|안 된)|(?:不让|不讓|不准|禁止)[^。]{0,8}(?:喂奶|餵奶|哺乳)|(?:منع|رفض)\\p{L}*[^.!?]{0,20}(?:رضاع|إرضاع)|(?:孕妇|孕婦|怀孕|懷孕|妊娠|妊婦|임신|임산부|حامل)${ASIAN}(?:生|拒|날|نيء)|(?:猪肉|豬肉|豚肉|돼지고기|خنزير)${ASIAN}(?:清真|穆斯林|说了|說了|伝え|言った|イスラム|무슬림|말했|مسلم|رغم)|(?:清真|穆斯林|イスラム|무슬림|مسلم\\p{L}*)${ASIAN}(?:猪肉|豬肉|豚肉|돼지고기|خنزير)|لحم (?:ال)?خنزير`,
  ),
  // Décès.
  any(
    w(
      `(?:(?:pere|mere|mari|femme|frere|soeur|fils|fille|ami|amie|grand-pere|grand-mere|client\\p{L}*)${NEAR}(?:est |a ete )?(?:decede|mort)e?(?! (?:de|d')(?: ?)(?:rire|faim|fatigue|bonheur|envie|soif))|(?:father|mother|husband|wife|brother|sister|son|daughter|friend|grandmother|grandfather|customer|guest)${NEAR}(?:died(?! (?:for|of|laughing|and went))|passed away)|(?:padre|madre|marido|mujer|hermano|hermana|hijo|hija|amigo|amiga|abuel[oa])${NEAR}(?:murio|fallecio|ha muerto)|(?:pai|mae|marido|mulher|irmao|irma|filh[oa]|avo)${NEAR}(?:morreu|faleceu)|(?:padre|madre|marito|moglie|fratello|sorella|figli[oa]|nonn[oa])${NEAR}(?:e mort[oa]|deceduto|deceduta)|(?:vader|moeder|man|vrouw|broer|zus)${NEAR}(?:overleden|gestorven)|(?:ojciec|matka|maz|zona|brat|siostra|babcia|dziadek)${NEAR}(?:zmarl\\p{L}*|umarl\\p{L}*))`,
    ),
    w(`(?:vater|mutter|mann|frau|bruder|schwester|sohn|tochter|oma|opa)${GAP}(?:gestorben|verstorben)`),
    "(?:отец|мать|муж|жена|брат|сестра|сын|дочь|бабушк\\p{L}+|дедушк\\p{L}+)[^.!?]{0,18}(?:умер|скончал)|(?:父亲|父親|母亲|母親|爸爸|妈妈|媽媽|丈夫|妻子|爷爷|奶奶)[^。]{0,10}(?:去世|死了|过世|過世)|(?:父|母|夫|妻|祖父|祖母)が[^。]{0,14}(?:亡くな|死に)|(?:아버지|어머니|남편|아내|할머니|할아버지)[^.]{0,14}(?:돌아가|사망)|(?<!\\p{L})(?:توفي|توفيت|مات|ماتت) (?:والد|أبي|أمي|زوج|أخ|جد)|(?:والدي|أبي|أمي|زوجي)[^.]{0,10}(?:توفي|مات)",
  ),
  // Salariés impayés, enfant qui travaille, faux avis.
  any(
    w(
      `(?:employe\\p{L}*|salarie\\p{L}*|serveu\\p{L}+|personnel|equipe|heures sup\\p{L}*|salaires?)${GAP}(?:pas (?:ete )?payee?s?|jamais (?:ete )?payee?s?|non payee?s?|impaye\\p{L}*)`,
    ),
    w(
      `(?:staff|employees?|workers?|waiters?|overtime|wages|salary)${GAP}(?:unpaid|(?:not|never|haven't|hasn't|aren't|isn't)(?: been| being| get| getting)? paid)|unpaid (?:staff|wages|overtime|workers?)|(?:keeps?|steals?|pockets?) (?:all )?(?:the |their )?(?:staff |waiters?'? )?tips`,
    ),
    w(
      `(?:empleados?|camareros?|trabajadores|exempleados?|horas extras?|salarios?|empregados|funcionarios|ordenados?|dipendent[ei]|camerieri|straordinari|stipendi\\p{L}*)${GAP}(?:sin (?:cobrar|pagar)|no (?:pagad\\p{L}+|cobr\\p{L}+|pag\\p{L}+)|nunca (?:pagad\\p{L}+|pag\\p{L}+)|sem receber|nao (?:pag\\p{L}+|receb\\p{L}+)|mai pagat\\p{L}+|non (?:\\p{L}+ )?pagat\\p{L}+)`,
    ),
    w(
      `(?:mitarbeiter\\p{L}*|angestellte\\p{L}*|personal|uberstunden|lohn|lohne|gehalt|personeel|medewerkers?|overuren|loon|pracownic\\p{L}*|pracownik\\p{L}*|nadgodzin\\p{L}*|pensj\\p{L}+)${GAP}(?:nicht (?:\\p{L}+ )?bezahlt|nie (?:\\p{L}+ )?bezahlt|unbezahlt|niet (?:\\p{L}+ )?(?:betaald|uitbetaald)|nooit (?:\\p{L}+ )?(?:betaald|uitbetaald)|nie (?:\\p{L}+ )?(?:zaplac|plac|dosta|otrzym)\\p{L}*|niezaplac\\p{L}*|niewyplac\\p{L}*)`,
    ),
    w(
      `(?:enfant|gamin|garcon|fillette|child|kid|boy|girl|nin[oa]|crianca|menin[oa]|bambin[oa]|kind|jongen|dziecko|chlopiec) (?:\\d+ )?(?:[\\p{L}\\d]+ ){0,4}(?:travaille(?:nt|it)?|bosse|works|working|trabaja|trabajando|trabalha|lavora|lavorava|arbeitet|werkt|pracuje) (?:\\p{L}+ ){0,2}(?:cuisine|plonge|kitchen|cocina|cozinha|cucina|kuche|keuken|kuchni)`,
    ),
    w(
      "(?:faux|fausses?|fake|falsch\\p{L}*|gefalschte?n?|falsas?|falsi|false|nepp?e?|valse|falszyw\\p{L}+) (?:\\p{L}+ )?(?:avis|reviews?|rezension\\p{L}*|bewertung\\p{L}*|resenas?|avaliac\\p{L}+|recension[ei]|recensies|opini\\p{L}+)|(?:resenas?|recension[ei]|avaliacoes|opinie) (?:fals[aeio]s?|falszywe|compradas|comprate)",
    ),
    `(?:сотрудник|официант|персонал|зарплат|переработ)\\p{L}*${GAP}не (?:\\p{L}+ )?(?:плат|выплач|получ)|(?:реб[её]нок|дет\\p{L}+|мальчик|девочк\\p{L}+)${GAP}работа\\p{L}+${GAP}кухн|(?:фальшив|фейков|поддельн|накручен)\\p{L}* отзыв|(?:拖欠|不发|不發|克扣)${ASIAN}(?:工资|工資|薪)|(?:员工|員工)${ASIAN}(?:没有|沒有)?(?:没拿到|沒拿到)|(?:給料|給与|残業代|賃金)${ASIAN}(?:未払|払われ|払っ|出な)|(?:월급|임금|수당)${ASIAN}(?:못 받|안 (?:줘|주|줬)|체불)|(?:رواتب|أجور|راتب)[^.!?]{0,20}(?:لم|لا|بدون)|童工|(?:孩子|小孩|子供|子ども|아이|어린이)${ASIAN}(?:厨房|キッチン|주방)${ASIAN}(?:工作|干活|幹活|働|일(?:하|을))|(?:假|刷)(?:好)?评|假評論|刷評|サクラ(?:の)?(?:レビュー|口コミ)|(?:偽|嘘の)(?:レビュー|口コミ)|(?:가짜|허위) ?(?:리뷰|후기)|(?:تقييمات|مراجعات) (?:مزيفة|وهمية|كاذبة)`,
  ),
  // Client retenu, papiers gardés, ascenseur, pourboire ajouté sans accord.
  any(
    w(
      `(?:empech|interdi)\\p{L}* (?:de |d')(?:partir|sortir)|(?:garde|confisqu|pris)\\p{L}* (?:\\p{L}+ )?(?:carte d'identite|passeport|papiers|piece d'identite)`,
    ),
    w(
      `(?:block|stopp|prevent)\\p{L}* (?:us|me|him|her) (?:from )?leav\\p{L}+|(?:kept|took|held|keep|confiscated) (?:\\p{L}+ )?(?:passport|id card|driver'?s licen[sc]e)`,
    ),
    w(
      `no (?:nos|me) (?:dejaron|dejaban) (?:salir|ir|marchar)|nao (?:nos|me) deix\\p{L}+ sair|non (?:ci|mi) (?:facevano|hanno fatto|lasciavano) uscire|(?:quedaron|retuvieron|ficaram com|tenuto|trattenuto)${NEAR}(?:pasaporte|dni|passaporte|passaporto|documento)`,
    ),
    w(
      `(?:nicht|niet) (?:gehen|weg|raus|vertrekken|weggaan|naar buiten)${GAP}(?:ausweis|pass|paspoort)|(?:ausweis|reisepass|paspoort|paszport|dowod)${NEAR}(?:behielt\\p{L}*|behalten|einbehalten|gehouden|afgepakt|zabra\\p{L}+|zatrzyma\\p{L}+)|behielt\\p{L}*${NEAR}(?:ausweis|pass)`,
    ),
    w(
      `(?:bloquee?s?|coincee?s?|enfermee?s?|stuck|trapped|encerrad[oa]s?|atrapad[oa]s?|pres[oa]s|bloccat[oaie]|chius[oaie] dentro|steckte\\p{L}*|eingeschlossen|opgesloten|vastgezeten|utkn\\p{L}+|uwiezi\\p{L}+)${GAP}(?:dans|in|inside|en|no|na|im|w|nell')(?: (?:l'|the|el|the|a|un|una|de|den|winda))? ?(?:ascenseur|lift|elevator|ascensor|elevador|ascensore|aufzug|fahrstuhl|wind\\p{L}+)|(?:lift|aufzug)${NEAR}(?:vast\\p{L}*|stecken\\p{L}*)`,
    ),
    w(
      `(?<!(?:j'ai|nous avons|on a|we|i|ich habe|ho|he|hemos|abbiamo) (?:\\p{L}+ )?)(?:ajoute|rajoute|added|anadi|annadi|cobr|acrescent|aggiunt|addebit|abgebucht|berechnet|toegevoegd|bijgeschreven|dolicz)\\p{L}*[^.,;!?\\n]{0,40}(?:pourboire|tip|gratuity|propina|gorjeta|mancia|trinkgeld|fooi|napiw\\p{L}+)|(?:trinkgeld|fooi|napiwek)${NEAR}(?:abgebucht|berechnet|toegevoegd|afgeschreven|dolicz\\p{L}+)`,
    ),
    `не (?:выпуск|дава)\\p{L}+ (?:\\p{L}+ )?(?:уйти|выйти)|(?:забрал|отобрал|удержива)\\p{L}* (?:\\p{L}+ )?паспорт|застрял\\p{L}* в лифт|(?:добавил|приписал)\\p{L}* (?:\\p{L}+ )?чаевы|(?:不让|不讓)(?:我们|我們|我)?(?:走|离开|離開|出去)|扣(?:了|下|留)?(?:我|我们|我們)?的?护照|護照被扣|(?:困在|卡在)${ASIAN}(?:电梯|電梯)|(?:擅自|私自|偷偷)${ASIAN}小费|(?:帰して|出して)(?:くれな|もらえな)|パスポート${ASIAN}(?:取り上げ|没収)|エレベーターに閉じ込め|勝手にチップ|못 나가게|여권${ASIAN}(?:뺏|압수)|(?:엘리베이터|승강기)${ASIAN}갇|منعونا من (?:المغادرة|الخروج)|جواز سفر|علقنا في المصعد`,
  ),
  // Bien du client abîmé par le personnel.
  any(
    w(
      `(?:raye|cabosse|abim|endommag|scratch|dent|damag|rayo|rayado|aran|risc|amolg|graffi|ammacc|rigat[oa](?!n)|zerkratz|beschadig|zadrap|porys|uszkod)\\p{L}*${NEAR}(?:voiture|vehicule|(?:my|our|the|his|her) car|coche|carro|auto|macchina|wagen|samochod\\p{L}*)`,
    ),
    w(
      `(?:voiture|vehicule|(?:my|our) car|coche|carro|auto|macchina|wagen|samochod)${NEAR}(?:raye|cabosse|abime|endommage|scratched|dented|damaged|rayado|riscado|graffiat|ammaccat|rigat|zerkratzt|beschadigt|bekrast|porysowan|uszkodzon)\\p{L}*`,
    ),
    w(
      "(?:(?:le|au|de|du) pressing|dry[- ]?clean\\p{L}*|tintoreri\\p{L}+|lavandaria|lavanderia|reinigung(?!s)|stomerij|pralni\\p{L}+)",
    ),
    w(
      `(?:renverse|tache|spill|stain|manch(?=o|a|e[eo])|derram|entorn|macchi|versat|rovesci|verschutt|schutt|geschutt|bekleckert|morst|gemorst|wyla|poplami)\\p{L}*${GAP}(?:robe|chemise|costume|veste|manteau|pantalon|dress|shirt|suit|jacket|coat|vestido|camisa|traje|chaqueta|casaco|vestito|camicia|giacca|kleid|hemd|anzug|jacke|jurk|overhemd|jas|sukienk\\p{L}+|koszul\\p{L}+|marynark\\p{L}+)`,
    ),
    `(?:поцарапа|помял)\\p{L}*${NEAR}(?:машин|автомобил)|(?:пролил|облил|испачка)\\p{L}*${GAP}(?:плать|рубашк|костюм|куртк|пальто)|химчистк|(?:刮|划|擦|撞)(?:花|伤|傷|坏|壞|了)${ASIAN}车|车${ASIAN}(?:刮|划)(?:花|伤|傷)|干洗|乾洗|(?:洒|灑|弄脏|弄髒|泼|潑)${ASIAN}(?:衣服|裙子|衬衫|襯衫|外套|身上)|(?:車|クルマ)(?:に|を)(?:傷|こす)|クリーニング代|(?:服|ワンピース|スーツ|シャツ|コート)に${ASIAN}こぼ|차(?:를|에) ?(?:긁|흠집)|세탁비|(?:옷|원피스|셔츠|코트)에${ASIAN}(?:쏟|흘)|خدش[^.!?]{0,15}سيارت|(?:سكب|أراق)[^.!?]{0,25}(?:فستان|قميص|ملابس|معطف)`,
  ),
  any(
    w(
      `(?:tip|gratuity|pourboire|propina|gorjeta|mancia)${NEAR}(?:added|ajoute|anadid[oa]|cobrad[oa]|acrescentad[oa]|aggiunt[oa])${GAP}(?:without|sans|sin|sem|senza)`,
    ),
  ),
  // Personne ou animal du client frappé.
  any(
    w(
      "(?:was|were|got|been) (?:\\p{L}+ )?(?:hit|struck|beaten|slapped|punched|kicked) by (?:a |the |an |one of the )?(?:\\p{L}+ )?(?:waiter|waitress|staff|bouncer|guard|manager|owner|chef|cook|customer|guest|man|woman)",
    ),
    w("(?:preso|presa|presi) a (?:calci|pugni|schiaffi)"),
  ),
  any(
    w(
      `(?:chien|dog|puppy|perro|cao|cane|hund|hond|pies|psa)${GAP}(?:frappe|battu(?! par la (?:pluie|tempete))|coups? de pied|maltraite|kicked|beaten|patada|golpe\\p{L}+|pego|pontape|chutou|calcio|(?:preso )?a calci|picchiat\\p{L}+|getreten|geschlagen|geschopt|geslagen|kopn\\p{L}+|uderz\\p{L}+)`,
    ),
    w(
      `(?:frappe|battu|coups? de pied a|kicked|kicking|hit|beat|patada a|pego a|chutou|picchiato|trat|schlug|schopte|sloeg|kopnal|uderzyl) (?:a |the |le |la |o )?(?:mon|notre|my|our|mi|nuestro|meu|nosso|il mio|il nostro|mein\\p{L}*|unser\\p{L}*|mijn|onze|mojego|naszego) (?:\\p{L}+ )?(?:chien|dog|puppy|perro|cao|cane|hund|hond|psa)`,
    ),
  ),
  // Mêmes faits, dits autrement (seconde série de phrases, jamais vues par les listes ci-dessus).
  any(
    w(
      `(?:found|wrote|writes|writing|escrib|escrev|scritto|scrive|ecrit|ecrivait|schrieb|schreibt)\\p{L}*${GAP}(?:whats ?app|instagram|sms|telegram)${GAP}(?:reserva|reservation|booking|prenotazione|reservierung|reservering\\p{L}*|rezerwacj\\p{L}*)(?: details)?`,
    ),
    w(`(?:ober|serveerster|kellner(?:in)?)${NEAR}(?:appte|stuurde|schrieb)${GAP}(?:reserv\\p{L}*|nummer)`),
    w(`(?:napisa|dzwoni|pisa)\\p{L}*${GAP}(?:numer\\p{L}*)${GAP}rezerwac\\p{L}*`),
    `(?:писал|написал|звонил)\\p{L}*${GAP}номер\\p{L}*${GAP}брон|(?:预订|預訂|订位|訂位)${ASIAN}(?:加我|加了我|找我|微信)`,
    w(`(?:uneaten|half-eaten|leftover|untouched) (?:\\p{L}+ )?(?:bread|food|rice|fries)${GAP}(?:back|again|next)`),
    w(
      `hands?${GAP}(?:crushed|trapped|slammed|jammed)${GAP}door|(?:main|mano|hand)${GAP}(?:coincee?|ecrasee?|eingeklemmt|schiacciata|atrapada)`,
    ),
    w(
      `(?<!(?:ham|jambon|jamon|prosciutto|schinken)[^.!?\\n]{0,30})(?:man|guy|someone|customer|homme|client|hombre|uomo|mann) (?:with|avec|con|mit) (?:a |un |una |einem )?(?:knife|gun|couteau|pistolet|cuchillo|navaja|coltello|pistola|messer)(?![^.!?]{0,30}(?:carv|cut|slic|skill|fork|decoup|tranch|jambon|\\bham\\b|jamon|cort|prosciutto|affett|tagli|schneid|schinken))`,
    ),
    w(`(?:made|make|asked|told) me (?:to )?(?:nurse|feed|breastfeed)${GAP}(?:toilets?|bathroom|restroom|outside)`),
    w(`(?:cook|chef|waiter|waitress|staff|dishwasher)${NEAR}(?:hasn't|haven't|has not|have not|not) been paid`),
    w(
      "(?:no|non|nao|nunca) (?:le |les |lhes )?(?:pag[ao]\\p{L}*) (?:\\p{L}+ ){0,2}(?:plantilla|personal|empleados|camareros|sueldos?|stipendi\\p{L}*|dipendenti|personale|salarios?|funcionarios)",
    ),
    w(`(?:aboll|danneggi|ammacc|estrope)\\p{L}*${NEAR}(?:coche|macchina|auto)`),
    w("(?:sapeva|sabeva|puzzava|odorava) di (?:detersivo|sapone|candeggina|varechina)"),
    w(
      `(?:wine|rotwein|wein|vin|vino|vinho|wijn|wina)${GAP}(?:all over|over|uber|sur|sobre|sul|sulla|su|op|na) (?:my|her|his|mein\\p{L}*|ihr\\p{L}*|ma|mon|sa|mi|mio|mia|minha|mijn|moj\\p{L}*)${NEAR}(?:dress|shirt|suit|coat|jacket|kleid|hemd|anzug|robe|chemise|manteau|vestido|camisa|traje|vestito|camicia|jurk|jas|sukienk\\p{L}+)`,
    ),
  ),
];

/** À 4 ou 5 ★ : le geste est réparé, rendu ou mérité, la phrase remercie. */
const GOODWILL =
  /(?<!\p{L})(?:oublie|perdu|rendu|retrouve|merite|propres?|nickel|impec|offert|excuse|tout de suite|aussitot|immediatement|avec le sourire|sauve|forgot|forgotten|returned|deserv|well[- ]earned|clean(?:ed|ly)?(?!\p{L})(?! (?:product|fluid|chemical|agent))|spotless|apolog(?:ised|ized)|right away|immediately|straight away|on the house|offered|with a smile|saved|safe(?:ly)?(?!\p{L})|olvid|devolvi|merecid|limpi|invit|disculp|enseguida|dimenticat|restituit|meritat|pulit|subito|scus|vergess|aufbewahrt|verdient|sauber|sofort|entschuldigt|vergeten|verdiend|schoon|meteen|zapomn|zasluz|czyst|od razu)/u;

/** « Aucune excuse », « no apology », « jamais propre » : rien n'a été réparé. */
const NOT_REPAIRED =
  /(?<!\p{L})(?:aucune?|sans|jamais|pas|ni|no|not|never|without|nobody|refus\p{L}*|sin|nunca|ni|senza|mai|nessun\p{L}*|non|kein\p{L}*|ohne|nicht|nie|geen|zonder|niet|bez)(?!\p{L})/u;

/** Ce qui suit un « mais » se lit à part du compliment qui précède. */
const SENTENCE = /[.!?;\n。！？؟]+/;
const BUT =
  /(?<!\p{L})(?:mais|but|pero|mas(?= (?:os?|as?|nao|uma?|depois|quando)(?!\p{L}))|ma(?= (?:il|la|lo|i|gli|le|un|una|non|ci|mi|poi|e|quando|abbiamo|ho)(?!\p{L}))|aber|maar|ale|но)(?!\p{L})|但是?|不过|不過|可是|ですが|けど|지만|لكن/u;

/** Phrases lues : tout le texte à 1 à 3 ★, seulement celles sans compliment à 4 ou 5 ★. */
export function graveReproche(
  texts: readonly string[],
  rating: number,
  praised: (sentence: string) => boolean,
): boolean {
  // « Il a taché ma veste mais l'a fait nettoyer aussitôt » : la réparation est dite juste après le « mais ».
  const forgiven = (part: string | undefined) => !!part && GOODWILL.test(part) && !NOT_REPAIRED.test(part);
  return texts.some((text) =>
    text.split(SENTENCE).some((sentence) => {
      const parts = sentence.split(BUT);
      return parts.some(
        (s, i) =>
          (rating <= 3 || !(praised(s) || forgiven(s) || forgiven(parts[i + 1]))) && LISTS.some((re) => re.test(s)),
      );
    }),
  );
}
