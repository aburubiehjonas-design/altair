/**
 * « Fire in the kitchen », « 我生病了 », « donde esta mi nomina » : une question entière écrite dans la langue de la personne
 * (tour 204). Beaucoup d'équipes de cuisine lisent mal le français, et l'aide répondait « rien de sûr » même pour un feu.
 * Chaque phrase connue renvoie à la question française que l'aide sait lire ; un danger ajoute la consigne dans la langue
 * de la personne. Un mot seul (« payslip ») passe par `autres-langues.ts`. Aucune phrase d'ici ne s'écrit en français (testé).
 * Règles pures, côté serveur seulement.
 */
import { sansAccent } from "@/lib/format/sans-accent";
import { enFrancais } from "@/lib/search/autres-langues";

export type Langue = "en" | "es" | "pt" | "ar" | "zh" | "bn" | "ta";
type Danger =
  "feu" | "fumee" | "chute" | "poison" | "gaz" | "brulure" | "coupure" | "etouffe" | "courant" | "vie" | "agression";
type Phrases = Partial<Record<Langue, string>>;

export interface Comprise {
  langue: Langue;
  /** La question en français, ou null : la langue est reconnue, pas la question. */
  fr: string | null;
  danger: boolean;
  /** Ce qu'on dit à la personne, dans sa langue. */
  dit: string;
}

/** Du plus précis au plus large : « allergique et ne respire plus » avant « ne respire plus ». */
const DANGERS: readonly { fr: string; dit: Danger; si: Phrases }[] = [
  {
    fr: "réaction allergique",
    dit: "vie",
    si: {
      en: "allergic reaction|anaphyla(?:xis|ctic)|allerg(?:y|ic) .*(?:breathe|breathing|swell\\w*|swollen|choking)",
      es: "reaccion alergica|alergic[oa] .*(?:respira\\w*|hincha\\w*)",
      pt: "reacao alergica|alergic[oa] .*(?:nao consegue respirar|inchad\\w*)",
      ar: "رد فعل تحسسي|صدمة تحسسية|حساسية شديدة|حساسية.*(?:يتنفس|تنفس|تورم)",
      zh: "过敏反应|严重过敏|过敏.*(?:呼吸|肿)|過敏.*(?:呼吸|腫)",
      bn: "অ্যালার্জি.*(?:শ্বাস|ফুলে)",
      ta: "ஒவ்வாமை.*(?:மூச்சு|வீங்க|வீக்க)|அலர்ஜி.*(?:மூச்சு|வீங்க|வீக்க)",
    },
  },
  {
    fr: "une personne s'étouffe",
    dit: "etouffe",
    si: {
      en: "choking|choked on|(?:is|are) chok\\w+|something stuck in (?:his|her|my) throat",
      pt: "engasg\\w*|(?:a|se) sufoca(?:r|ndo)|sufocando",
      es: "(?:se|me) (?:esta |estoy |ha |he )?(?:ahog\\w*|asfixi\\w*|atragant\\w*)",
      ar: "يختنق|تختنق|اختنق|اختناق",
      zh: "噎住|噎到|窒息|卡住喉咙|卡在喉咙|卡住喉嚨",
      bn: "গলায় আটকে|গলায় খাবার আটক",
      ta: "மூச்சு(?:த்)? ?திணற|தொண்டையில் (?:சிக்க|மாட்ட)",
    },
  },
  {
    fr: "un collègue s'est électrocuté",
    dit: "courant",
    si: {
      en: "electrocuted|electric(?:al)? shock|got (?:a |an )?shock",
      pt: "choque eletrico|eletrocutad\\w*|(?:levou|apanhou) (?:um )?choque",
      es: "electrocutad\\w*|electrocuto|descarga electrica|calambrazo",
      ar: "صعق|صدمة كهربائية|ضربه الكهرباء|ضربته الكهرباء",
      zh: "触电|觸電",
      bn: "বিদ্যুৎস্পৃষ্ট|কারেন্টের শক|শক খেয়ে",
      ta: "மின்சாரம் தாக்க|மின் அதிர்ச்சி|ஷாக் அடித்த",
    },
  },
  {
    fr: "une personne ne respire plus",
    dit: "vie",
    si: {
      en: "(?:not|stopped|isn t|can t|cannot|can not|doesn t|hard to|trouble|difficulty) breath\\w*|unconscious|faint(?:ed|s|ing)|passed out|(?:he|she|someone|colleague|customer|client|cook|chef|waiter) (?:has )?collapsed|heart attack|cardiac arrest|chest pain|(?:he|she|person|colleague|customer) (?:is )?(?:not responding|unresponsive)|having a (?:seizure|stroke|fit)|(?:(?<=^ )|(?:he|she|person|colleague|customer|client|chef|cook|man|woman|someone|and) (?:is |s |has )?)(?:not|isn t|stopped|doesn t|won t) mov(?:e|ing)|(?:won t|not|doesn t) wake up|not waking up",
      pt: "nao (?:esta a |esta )?respira\\w*|nao consegu\\w+ respirar|desmai(?:ou|ei|ada|ado)|(?:esta|ficou) inconsciente|ataque cardiaco|enfarte|dor no peito|(?<!(?:maquina|porta|ecra|cursor) )nao (?:se )?(?:mexe|move)|nao acorda",
      es: "no (?:esta )?respira\\w*|no pued\\w+ respirar|(?:esta|quedo) inconsciente|se ha desmayado|se desmay\\w*|desmayad\\w*|infarto|ataque al corazon|paro cardiaco|convulsion(?:es|ando)|dolor en el pecho|(?<!(?:maquina|puerta|pantalla|aparato) )no se (?:mueve|despierta)|no reacciona",
      ar: "(?:لا|ما) (?:يتنفس|تتنفس|يستطيع التنفس|تستطيع التنفس|استطيع التنفس)|فاقد الوعي|فاقدة الوعي|فقد الوعي|فقدت الوعي|أغمي علي|مغمى علي|أغمى علي|نوبة قلبية|أزمة قلبية|(?:لا|ما) (?:ي|ت)(?:تحرك|ستيقظ)|سكتة",
      zh: "没有呼吸|没呼吸|不呼吸|停止呼吸|不能呼吸|呼吸困难|无法呼吸|昏倒|晕倒|昏迷|失去知觉|没有意识|心脏病|心脏骤停|心跳停|抽搐|中风|暈倒|沒有呼吸|(?:他|她|人|同事|师傅|客人|厨师|老板)(?:\\S{0,3})(?:不动了|动不了|不能动|不會動|没有反应|没反应)|叫不醒",
      bn: "শ্বাস (?:নিচ্ছে না|নিতে পারছ|নেই|বন্ধ)|দম বন্ধ|অজ্ঞান|হার্ট অ্যাটাক|বুকে ব্যথা|নড়ছে না|নড়াচড়া করছে না|জ্ঞান নেই",
      ta: "மூச்சு (?:விடவில்லை|இல்லை|விட முடிய|வரவில்லை)|மயங்கி|மயக்கம்|மாரடைப்பு|நெஞ்சு வலி|அசையவில்லை|நகரவில்லை|எழுந்திருக்கவில்லை",
    },
  },
  {
    fr: "odeur de gaz",
    dit: "gaz",
    si: {
      en: "gas (?:is )?leak\\w*|leak\\w* (?:of )?gas|smell\\w* (?:of |like )?(?:a )?gas|gas smell",
      pt: "cheir\\w* (?:a|de) gas|vazamento de gas",
      es: "fuga de gas|escape de gas|hue?le a gas|olor a gas",
      ar: "(?:رائحة|ريحة) (?:ال)?غاز|تسرب (?:ال)?غاز|تسريب (?:ال)?غاز",
      zh: "(?:煤气|燃气|天然气|瓦斯)(?:泄漏|泄露|漏|味)|漏(?:煤气|燃气|天然气|瓦斯)|(?:煤氣|瓦斯)(?:洩漏|味)",
      bn: "গ্যাস (?:লিক|বের হচ্ছে)|গ্যাসের গন্ধ",
      ta: "(?:கேஸ்|எரிவாயு|வாயு) (?:கசி|லீக்|வாசனை|நாற்ற|கசிவு)",
    },
  },
  {
    fr: "hémorragie",
    dit: "coupure",
    si: {
      en: "bleeding|(?:a )?lot of blood|blood everywhere|cut off (?:my|his|her|a) (?:finger|thumb|hand)\\w*",
      pt: "a sangrar|sangrando|muito sangue|hemorragia",
      es: "sangra(?:ndo)?|mucha sangre|no para de sangrar|hemorragia",
      ar: "ينزف|تنزف|أنزف|نزيف|دم كثير",
      zh: "流血|出血|止不住血",
      bn: "রক্ত (?:পড়|বের|বন্ধ)|রক্তপাত|অনেক রক্ত",
      ta: "(?:இ)?ரத்தம்|இரத்தப்போக்கு",
    },
  },
  {
    fr: "je me suis brûlé la main",
    dit: "brulure",
    si: {
      en: "(?:my|his|her) (?:hand|arm|finger|face|leg|foot|skin|eye|wrist|neck)s? (?:is |are |got |was )?burn(?:ed|t|ing)|burn\\w* (?:on |to )?(?:my|his|her|their) (?:\\w+ )?(?:self|hand|arm|finger|face|leg|foot|feet|skin|eye|wrist|neck)s?|burn\\w* (?:my|him|her|them)sel(?:f|ves)|(?:i|he|she|someone|colleague) (?:just |got |have |has |is |am |m |was )*(?:badly )?burn(?:ed|t)(?= $| (?:by|with|badly|himself|herself))|hot oil on (?:my|his|her|me|him)\\w*",
      pt: "(?:me queimei|queimei me|se queimou|queimou se)|queim(?:ei|ou) (?:a mao|o braco|o dedo|a cara|o rosto|o pe|a perna)",
      es: "(?:me|se) (?:(?:he|ha) )?quem(?:e|o|ado|ada)(?! (?:el|la|los|las) (?!mano|cara|brazo|dedo|pie|pierna|ojo))",
      ar: "(?:احترقت|أحرقت|حرقت|احترق|حرق) (?:يد|إصبع|ذراع|وجه|قدم|رجل)|حروق|زيت ساخن على",
      zh: "(?:手|脸|脚|胳膊)被?烫|烫伤|烧伤|烫到|烧到(?:手|脸)|燙傷|燒傷|燙到",
      bn: "(?:হাত|পা|মুখ|আঙুল|শরীর) পুড়|পুড়ে গেছি",
      ta: "(?:கை|விரல்|முகம்|கால்)\\S* சுட்ட|தீக்காய|சூடு பட்ட",
    },
  },
  {
    fr: "je me suis coupé le doigt",
    dit: "coupure",
    si: {
      en: "cut (?:my|his|her|their) (?:\\w+ )?(?:self|hand|finger|thumb|arm|leg|palm|face|foot|wrist)s?|cut (?:him|her|them)sel(?:f|ves)|cut myself",
      pt: "me cortei|cortei me|se cortou|cortou se|cort(?:ei|ou) (?:a mao|o dedo|o braco|a perna)",
      es: "(?:me|se) (?:(?:he|ha) )?cort(?:e|o|ado|ada) (?:la mano|el dedo|el brazo|la pierna|un dedo|el pulgar|con)|me (?:he cortado|corte)(?= $)",
      ar: "(?:جرحت|قطعت|جرح) (?:يد|إصبع|ذراع)|انجرح",
      zh: "(?:手|手指)被?(?:割|切)|切到(?:手|了手)|割伤|割到手|切伤|划伤|割傷|切傷",
      bn: "(?:হাত|আঙুল) কেটে|কেটে গেছে (?:হাত|আঙুল)",
      ta: "(?:கை|விரல்)\\S* வெட்ட|வெட்டுக்காய",
    },
  },
  {
    fr: "départ de feu",
    dit: "feu",
    si: {
      // Seul, après un appel à l'aide ou avec un lieu : « ticket fire », « vin Fogo » et « chef Fuego absent » sont des noms (CA17-17).
      en: "(?<=^ |(?:help|fire|a|the|big|huge) )fire(?= $| (?:please|help|now|here|fire) )|(?:there is|there s|there are|we have|big|small) (?:a |an )?(?:big |small |grease |oil )?fires?|(?:oil|grease|kitchen|bin|fryer) (?:is |has )?(?:a )?(?:on |caught )?fire|fire in|on fire|(?:caught|catching|catch|started a|starting a) fire|burning (?:down|kitchen)|(?:kitchen|fryer|oven|oil|pan|bin|restaurant|hood|grill|towel) (?:is |s )?burning|flames",
      pt: "incendio (?:na|no|em)|(?<=^ |(?:socorro|ajuda|ha|tem|um|com|o|fogo) )fogo(?= $| (?:na|no|em|aqui|fogo) )|pegou fogo|(?:a |o )?(?:cozinha|fritadeira|oleo|forno|panela|lixo) (?:esta )?(?:a arder|pegando fogo)|esta a arder|(?:com|ha|em|tem) chamas",
      es: "incendio|(?<=^ |(?:hay|un|el|socorro|auxilio|ayuda|fuego) )fuego(?= $| (?:en|aqui|fuego) )|hay (?:un )?fuego|fuego en|esta ardiendo|(?:arde|se quema) (?:la|el) (?:cocina|freidora|aceite|horno|restaurante)|(?:cocina|freidora|aceite|horno) (?:se quema|en llamas|ardiendo)|(?:en|hay|con) llamas",
      ar: "حريق|حريقة|النار|هناك نار|يوجد نار|فيه نار|اشتعل|تحترق|لهب",
      zh: "着火|起火|火灾|失火|火警|著火|火災|烧起来|燒起來",
      bn: "আগুন",
      ta: "தீ ?(?:ப்)? ?பிடி|தீ விபத்து|நெருப்பு|தீ எரி",
    },
  },
  {
    fr: "il y a de la fumée dans la cuisine",
    dit: "fumee",
    si: {
      en: "(?:there is|there s|lots? of|too much|black|full of|see) (?:\\w+ )?smoke|(?<!(?:i|we|to|they|you|he|she|can|staff|clients|customers) )smoke (?:in|from|coming|everywhere)|(?:is|s|are|started|starts) smoking(?= $| (?:a lot|badly|now) )(?<!(?:he|she|someone|customer|client|colleague) (?:is|s|are|started|starts) smoking)|smell\\w* (?:of |like )?(?:something )?burning|burning smell",
      pt: "(?:muito|ha|tem|muita|sai|a sair) (?:fumo|fumaca)|(?:fumo|fumaca) (?:na|no|em|preto|preta|da|do)|a deitar fumo|cheir\\w* a queimado",
      es: "(?:hay|mucho|sale|echa\\w*) humo|humo (?:en|negro|de)|hue?le a quemado|olor a quemado",
      ar: "دخان|رائحة (?:حريق|احتراق)",
      zh: "冒烟|烟雾|很多烟|浓烟|冒煙|烧焦味|焦味",
      bn: "ধোঁয়া|পোড়া গন্ধ",
      ta: "புகை (?:வ|உள்ள|அதிக|மூட்ட)|கருகிய வாசனை|புகையாக",
    },
  },
  {
    fr: "il a avalé de la javel",
    dit: "poison",
    si: {
      en: "(?:drank|drunk|swallow\\w*|drink\\w*|inhal\\w*|breath\\w* in) (?:some |the |a )?(?:\\w+ )?(?:bleach|cleaning \\w+|cleaner|chemicals?|detergent|degreaser|descaler|acid|disinfectant|dish soap)|(?:bleach|cleaner|chemicals?|detergent|degreaser|acid|soap|oil|product) (?:\\w+ )?in (?:my|his|her|the) eyes?|mix\\w* bleach",
      pt: "(?:beb\\w+|engol\\w+|ingeri\\w+|inal\\w+) (?:\\w+ )?(?:lixivia|agua sanitaria|detergente|produto|desengordurante|acido|desinfetante)|(?:lixivia|agua sanitaria|detergente|produto|oleo|acido|sabao) (?:\\w+ )?(?:no olho|nos olhos)",
      es: "(?:beb\\w+|trag\\w+|ingeri\\w+|inhal\\w+) (?:\\w+ )?(?:lejia|detergente|producto|desengrasante|acido|desinfectante)|(?:lejia|detergente|producto|aceite|acido|jabon) (?:\\w+ )?en (?:el|los) ojos?",
      ar: "(?:شرب|شربت|ابتلع|ابتلعت) .*(?:جافيل|مبيض|كلور|منظف|كيماوي)|(?:جافيل|مبيض|كلور|منظف|زيت|مادة) .*(?:في|ب) ?(?:عين|العين)",
      zh: "(?:喝|吞|误食|误饮)(?:了|下)?.*(?:漂白|清洁剂|洗洁精|消毒|化学)|(?:漂白水|漂白剂|清洁剂|洗洁精|油|化学品)(?:进|溅|弄|喷)(?:了|到|进)*.*眼",
      bn: "(?:ব্লিচ|ক্লিনার|ডিটারজেন্ট|কেমিক্যাল).*(?:খেয়ে|গিলে|চোখে)|চোখে .*(?:ব্লিচ|ক্লিনার|তেল|কেমিক্যাল)",
      ta: "(?:ப்ளீச்|கிளீனர்|ரசாயன).*(?:குடி|விழுங்க|கண்)|கண்ணில் .*(?:ப்ளீச்|எண்ணெய்|ரசாயன)",
    },
  },
  {
    fr: "quelqu'un est tombé dans l'escalier",
    dit: "chute",
    si: {
      en: "(?:he|she|i|someone|colleague|customer|client|chef|cook|waiter|waitress|man|woman|child) (?:has |have |just )?(?:fell|fallen|slipped)(?! asleep| behind| sick| ill)|fell (?:down|off|from)|hit (?:his|her|my|the) head|(?:broke|broken) (?:his|her|my|an|a) (?:arm|leg|wrist|ankle|foot|hand|finger)",
      pt: "(?:caiu|cai|escorregou|escorreguei) (?:da|do|na|no|das|nas|pelas) (?:escada\\w*|chao|cozinha|cave|escadote)|(?:ele|ela|colega|cliente|alguem) (?:caiu|escorregou)(?! no (?:sono|golpe))|bat(?:eu|i) (?:com )?a cabeca|(?:partiu|parti|quebrou|quebrei) (?:o|a) (?:braco|perna|pulso|pe|mao|dedo)",
      es: "(?:se|me) (?:ha |he )?(?:cay\\w+|caido|cai|resbal\\w+)(?<!(?:sistema|red|wifi|internet|caja|pagina|web|app|aplicacion|venta|ventas) .{0,12})(?! (?:el|la|los|las|un|una|internet|bien|mal) )|golpe(?:o|ado|e)? (?:en )?la cabeza|(?:se|me) (?:ha |he )?(?:rompi\\w*|roto) (?:el|la|un|una) (?:brazo|pierna|muneca|tobillo|pie|mano|dedo)",
      ar: "سقط(?:ت)? (?:من|على|في|عن)|وقع(?:ت)? (?:من|على) (?:ال)?(?:درج|سلم|أرض|رأس)|ضرب رأس|كسر(?:ت)? (?:يد|ذراع|ساق|رجل)",
      zh: "摔(?:倒|下|了|伤|断)|跌倒|滑倒|撞到头|骨折",
      bn: "পড়ে (?:গেছে|গেছি|গিয়ে)|মাথায় আঘাত|(?:হাত|পা) ভেঙে",
      ta: "(?:கீழே|படியில்|படிக்கட்டில்) ?\\S* விழுந்|வழுக்கி விழு|தலையில் அடி|எலும்பு முறி",
    },
  },
  {
    fr: "on nous agresse",
    dit: "agression",
    si: {
      en: "robbery|(?:being |been |was |got )robbed|(?:has|have|with|holding) a (?:knife|gun|weapon)|(?:is |are |was |got )?attack(?:ed|ing) (?:me|us|him|her|by|the|a)|(?:is |are )?(?:hitting|hit|punched|beating) (?:me|us|him|her)|(?:are|is|people) fighting|threaten(?:s|ed|ing) (?:me|us|him|her)",
      pt: "assalto|assaltad\\w*|a agredir|agrediu|me bateu|bateu me|tem uma (?:faca|arma)|ameac\\w+",
      es: "atraco|nos roban|nos atacan|me ataca\\w*|me (?:ha|han) pegado|tiene un (?:cuchillo|arma)|tiene una (?:pistola|navaja)|amenaza(?:ndo)? con|se estan peleando",
      ar: "سطو|معه سكين|معه سلاح|يضربني|ضربني|يهددني|يهددنا|يتشاجر",
      zh: "抢劫|打架|持刀|拿着刀|拿刀(?:威胁|砍)|攻击我|打我|打人|威胁我|搶劫",
      bn: "ডাকাত|মারামারি|ছুরি নিয়ে|আমাকে মার|হামলা",
      ta: "கத்தியுடன்|கொள்ளை|என்னை (?:அடி|தாக்)|சண்டை போடு",
    },
  },
  {
    fr: "samu",
    dit: "vie",
    si: {
      en: "(?:call|need|want) (?:an |the )?(?:ambulance|doctor|firem[ea]n|firefighters)|(?:it s |this is |medical |we have )?(?:an )?emergency(?= $| (?:please|help|in|now))|(?:is|am|m|are|got|was|badly|seriously) (?:badly |seriously )?(?:injured|hurt)(?= $| (?:in|at|by|badly|his|her|my))|(?:been )?poisoned|bad accident",
      pt: "socorro|e uma emergencia|(?:chama\\w*|preciso de) (?:uma )?ambulancia|(?:esta|estou|ficou) ferid\\w*",
      es: "(?:llam\\w*|necesit\\w*) (?:a )?una ambulancia|es una emergencia|(?:esta|estoy) herid\\w*|auxilio",
      ar: "النجدة|إسعاف|حالة طارئة|طوارئ|مصاب",
      zh: "救命|急救|救护车|受伤|紧急情况|救護車|受傷",
      bn: "বাঁচাও|অ্যাম্বুলেন্স|জরুরি অবস্থা|আহত",
      ta: "காப்பாற்று|ஆம்புலன்ஸ்|அவசர உதவி|காயம்",
    },
  },
];

/** La consigne, courte : la carte française, avec ses numéros à toucher, reste juste au-dessus. */
const CONSIGNES: Record<Danger, Record<Langue, string>> = {
  feu: {
    en: "Fire: call 18 or 112. Never put water on burning oil. If the fire is not small, get everyone out, close the doors behind you and do not use the lift.",
    es: "Fuego: llame al 18 o al 112. Nunca eche agua sobre aceite ardiendo. Si el fuego no es pequeño, haga salir a todos, cierre las puertas y no use el ascensor.",
    pt: "Fogo: ligue para o 18 ou o 112. Nunca deite água em óleo a arder. Se o fogo não for pequeno, faça sair toda a gente, feche as portas e não use o elevador.",
    ar: "حريق: اتصل بالرقم 18 أو 112. لا تضع الماء أبداً على الزيت المشتعل. إذا لم يكن الحريق صغيراً، أخرج الجميع وأغلق الأبواب ولا تستعمل المصعد.",
    zh: "着火：请拨打 18 或 112。油着火时绝不能用水。如果火不小，让所有人离开，关上门，不要乘电梯。",
    bn: "আগুন: 18 বা 112 নম্বরে ফোন করুন। জ্বলন্ত তেলে কখনও পানি দেবেন না। আগুন ছোট না হলে সবাইকে বের করুন, দরজা বন্ধ করুন, লিফট ব্যবহার করবেন না।",
    ta: "தீ: 18 அல்லது 112-ஐ அழைக்கவும். எரியும் எண்ணெயில் ஒருபோதும் தண்ணீர் ஊற்ற வேண்டாம். தீ சிறியதாக இல்லையென்றால் அனைவரையும் வெளியேற்றி, கதவுகளை மூடவும். லிப்ட் பயன்படுத்த வேண்டாம்.",
  },
  fumee: {
    en: "Smoke: switch off the appliance. Never put water on oil or on anything plugged in. If you see flames, if the smoke gets thicker or if you cannot find where it comes from, get everyone out and call 18 or 112.",
    es: "Humo: apague el aparato. Nunca eche agua sobre aceite ni sobre un aparato enchufado. Si ve llamas, si el humo aumenta o si no sabe de dónde viene, haga salir a todos y llame al 18 o al 112.",
    pt: "Fumo: desligue o aparelho. Nunca deite água em óleo nem num aparelho ligado à corrente. Se vir chamas, se o fumo aumentar ou se não souber de onde vem, faça sair toda a gente e ligue para o 18 ou o 112.",
    ar: "دخان: أطفئ الجهاز. لا تضع الماء أبداً على الزيت ولا على جهاز موصول بالكهرباء. إذا رأيت لهباً أو زاد الدخان أو لم تعرف مصدره، أخرج الجميع واتصل بالرقم 18 أو 112.",
    zh: "冒烟：关掉设备。绝不能往油上或插着电的设备上浇水。如果看到火焰、烟越来越浓或找不到来源，让所有人离开并拨打 18 或 112。",
    bn: "ধোঁয়া: যন্ত্রটি বন্ধ করুন। তেলে বা বিদ্যুৎ সংযোগ থাকা যন্ত্রে কখনও পানি দেবেন না। আগুন দেখলে, ধোঁয়া বাড়লে বা কোথা থেকে আসছে না জানলে সবাইকে বের করে 18 বা 112 নম্বরে ফোন করুন।",
    ta: "புகை: கருவியை அணைக்கவும். எண்ணெயிலோ மின்சாரத்தில் இணைந்த கருவியிலோ ஒருபோதும் தண்ணீர் ஊற்ற வேண்டாம். தீ தெரிந்தால், புகை அதிகமானால் அல்லது எங்கிருந்து வருகிறது என்று தெரியாவிட்டால், அனைவரையும் வெளியேற்றி 18 அல்லது 112-ஐ அழைக்கவும்.",
  },
  chute: {
    en: "Do not move the person. Call 15 or 112 now if they hit their head, are in great pain, cannot move or do not answer normally. If in doubt, call. Do not leave them alone.",
    es: "No mueva a la persona. Llame al 15 o al 112 ahora si se golpeó la cabeza, tiene mucho dolor, no puede moverse o no responde con normalidad. En caso de duda, llame. No la deje sola.",
    pt: "Não mova a pessoa. Ligue já para o 15 ou o 112 se bateu com a cabeça, tem muitas dores, não se consegue mexer ou não responde normalmente. Em caso de dúvida, ligue. Não a deixe sozinha.",
    ar: "لا تحرك الشخص. اتصل الآن بالرقم 15 أو 112 إذا أصيب رأسه أو كان ألمه شديداً أو لا يستطيع الحركة أو لا يجيب بشكل طبيعي. عند الشك، اتصل. لا تتركه وحده.",
    zh: "不要移动伤者。如果撞到头、非常痛、不能动或反应不正常，马上拨打 15 或 112。不确定时也要打电话。不要让伤者一个人。",
    bn: "মানুষটিকে নড়াবেন না। মাথায় আঘাত লাগলে, খুব ব্যথা হলে, নড়তে না পারলে বা ঠিকমতো উত্তর না দিলে এখনই 15 বা 112 নম্বরে ফোন করুন। সন্দেহ হলে ফোন করুন। তাকে একা রাখবেন না।",
    ta: "அவரை நகர்த்த வேண்டாம். தலையில் அடிபட்டிருந்தால், வலி அதிகமாக இருந்தால், அசைய முடியாவிட்டால் அல்லது சரியாகப் பதில் சொல்லாவிட்டால் இப்போதே 15 அல்லது 112-ஐ அழைக்கவும். சந்தேகம் இருந்தால் அழைக்கவும். அவரைத் தனியாக விட வேண்டாம்.",
  },
  poison: {
    en: "Swallowed: do not make the person vomit, give nothing to eat or drink. In the eye or on the skin: rinse with lukewarm water for 15 minutes. Then call the poison centre: 01 40 05 48 48, day and night. If they breathe badly or pass out, call 15.",
    es: "Tragado: no provoque el vómito, no dé nada de comer ni de beber. En el ojo o la piel: enjuague con agua tibia 15 minutos. Después llame al centro de toxicología: 01 40 05 48 48, día y noche. Si respira mal o pierde el conocimiento, llame al 15.",
    pt: "Engolido: não faça vomitar, não dê nada de comer nem de beber. No olho ou na pele: lave com água morna durante 15 minutos. Depois ligue para o centro antivenenos: 01 40 05 48 48, dia e noite. Se respirar mal ou desmaiar, ligue para o 15.",
    ar: "إذا ابتلعه: لا تجعله يتقيأ ولا تعطه طعاماً ولا شراباً. في العين أو على الجلد: اشطف بماء فاتر 15 دقيقة. ثم اتصل بمركز مكافحة السموم: 01 40 05 48 48 ليلاً ونهاراً. إذا كان تنفسه صعباً أو فقد الوعي، اتصل بالرقم 15.",
    zh: "吞下：不要催吐，不要给吃的或喝的。进眼睛或沾到皮肤：用温水冲洗 15 分钟。然后拨打中毒急救中心：01 40 05 48 48，日夜都有人。如果呼吸困难或昏迷，请拨打 15。",
    bn: "গিলে ফেললে: বমি করাবেন না, কিছু খেতে বা পান করতে দেবেন না। চোখে বা চামড়ায় লাগলে: 15 মিনিট হালকা গরম পানিতে ধুয়ে নিন। তারপর বিষ নিয়ন্ত্রণ কেন্দ্রে ফোন করুন: 01 40 05 48 48, দিনরাত। শ্বাসকষ্ট হলে বা অজ্ঞান হলে 15 নম্বরে ফোন করুন।",
    ta: "விழுங்கியிருந்தால்: வாந்தி எடுக்க வைக்க வேண்டாம், சாப்பிடவோ குடிக்கவோ எதுவும் கொடுக்க வேண்டாம். கண்ணிலோ தோலிலோ பட்டால்: வெதுவெதுப்பான நீரில் 15 நிமிடம் கழுவவும். பின்னர் நச்சு மையத்தை அழைக்கவும்: 01 40 05 48 48, இரவும் பகலும். மூச்சு விட சிரமப்பட்டால் அல்லது மயங்கினால் 15-ஐ அழைக்கவும்.",
  },
  gaz: {
    en: "Gas: no flame, no light switch, no phone inside. Open the windows, get everyone out, then call 18 or 112 from outside.",
    es: "Gas: ninguna llama, ningún interruptor, ningún teléfono dentro. Abra las ventanas, haga salir a todos y llame al 18 o al 112 desde fuera.",
    pt: "Gás: nenhuma chama, nenhum interruptor, nenhum telefone lá dentro. Abra as janelas, faça sair toda a gente e ligue para o 18 ou o 112 lá fora.",
    ar: "غاز: لا تشعل ناراً ولا تلمس مفتاح الضوء ولا تستعمل الهاتف في الداخل. افتح النوافذ وأخرج الجميع، ثم اتصل بالرقم 18 أو 112 من الخارج.",
    zh: "煤气：不要点火，不要碰电灯开关，不要在室内用手机。打开窗户，让所有人出去，然后在外面拨打 18 或 112。",
    bn: "গ্যাস: ভেতরে আগুন জ্বালাবেন না, সুইচ ছোঁবেন না, ফোন ব্যবহার করবেন না। জানালা খুলুন, সবাইকে বের করুন, তারপর বাইরে থেকে 18 বা 112 নম্বরে ফোন করুন।",
    ta: "கேஸ்: உள்ளே நெருப்பு, மின் சுவிட்ச், தொலைபேசி எதையும் பயன்படுத்த வேண்டாம். ஜன்னல்களைத் திறந்து, அனைவரையும் வெளியேற்றி, வெளியே இருந்து 18 அல்லது 112-ஐ அழைக்கவும்.",
  },
  brulure: {
    en: "Burn: put it under cool running water now, until the pain stops. Put nothing else on the skin. If it is large, white or black, or on the face or hands, call 18 or 112.",
    es: "Quemadura: póngala ahora bajo agua fresca del grifo, hasta que pase el dolor. No ponga nada más en la piel. Si es grande, blanca o negra, o en la cara o las manos, llame al 18 o al 112.",
    pt: "Queimadura: ponha já debaixo de água fresca da torneira, até a dor passar. Não ponha mais nada na pele. Se for grande, branca ou preta, ou na cara ou nas mãos, ligue para o 18 ou o 112.",
    ar: "حرق: ضعه الآن تحت ماء الحنفية المعتدل حتى يزول الألم. لا تضع شيئاً آخر على الجلد. إذا كان كبيراً أو أبيض أو أسود، أو على الوجه أو اليدين، اتصل بالرقم 18 أو 112.",
    zh: "烫伤：马上用流动的凉水冲，直到不痛。不要在皮肤上涂任何东西。如果面积大、发白或发黑，或在脸上或手上，请拨打 18 或 112。",
    bn: "পোড়া: এখনই কলের ঠান্ডা পানির নিচে রাখুন, ব্যথা না কমা পর্যন্ত। চামড়ায় আর কিছু লাগাবেন না। পোড়া বড়, সাদা বা কালো হলে, অথবা মুখে বা হাতে হলে 18 বা 112 নম্বরে ফোন করুন।",
    ta: "தீக்காயம்: வலி நிற்கும் வரை இப்போதே குழாய் நீரின் கீழ் வைக்கவும். தோலில் வேறு எதுவும் பூச வேண்டாம். காயம் பெரிதாக, வெள்ளையாக அல்லது கருப்பாக இருந்தால், முகம் அல்லது கைகளில் இருந்தால் 18 அல்லது 112-ஐ அழைக்கவும்.",
  },
  coupure: {
    en: "Press hard on the wound with a clean cloth and do not let go. If it bleeds a lot, call 15 or 112 now. Do not pull out an object stuck in the wound.",
    es: "Apriete fuerte la herida con un paño limpio, sin soltar. Si sangra mucho, llame al 15 o al 112 ahora. No saque un objeto clavado en la herida.",
    pt: "Aperte com força a ferida com um pano limpo, sem largar. Se sangrar muito, ligue já para o 15 ou o 112. Não retire um objeto espetado na ferida.",
    ar: "اضغط بقوة على الجرح بقماش نظيف ولا تتركه. إذا كان النزيف شديداً، اتصل الآن بالرقم 15 أو 112. لا تنزع شيئاً مغروزاً في الجرح.",
    zh: "用干净的布用力按住伤口，不要松手。如果流血很多，马上拨打 15 或 112。不要拔出插在伤口里的东西。",
    bn: "পরিষ্কার কাপড় দিয়ে ক্ষতটি জোরে চেপে ধরুন, ছাড়বেন না। বেশি রক্ত পড়লে এখনই 15 বা 112 নম্বরে ফোন করুন। ক্ষতে কিছু গেঁথে থাকলে টেনে বের করবেন না।",
    ta: "சுத்தமான துணியால் காயத்தை அழுத்திப் பிடிக்கவும், விட வேண்டாம். அதிகமாக இரத்தம் வந்தால் இப்போதே 15 அல்லது 112-ஐ அழைக்கவும். காயத்தில் குத்தியிருக்கும் பொருளை எடுக்க வேண்டாம்.",
  },
  etouffe: {
    en: "Have someone call 15 or 112 now. If the person cannot speak or cough: 5 hard slaps between the shoulder blades, then 5 pulls in and up above the navel, from behind. Repeat.",
    es: "Haga llamar al 15 o al 112 ahora. Si la persona no puede hablar ni toser: 5 golpes fuertes entre los omóplatos y luego, desde detrás, 5 compresiones hacia dentro y arriba, encima del ombligo. Repita.",
    pt: "Peça a alguém que ligue já para o 15 ou o 112. Se a pessoa não consegue falar nem tossir: 5 pancadas fortes entre as omoplatas e depois, por trás, 5 compressões para dentro e para cima, acima do umbigo. Repita.",
    ar: "اطلب من شخص الاتصال الآن بالرقم 15 أو 112. إذا كان الشخص لا يستطيع الكلام ولا السعال: 5 ضربات قوية بين الكتفين، ثم قف خلفه واضغط 5 مرات إلى الداخل والأعلى فوق السرة. كرّر ذلك.",
    zh: "马上让人拨打 15 或 112。如果他不能说话也不能咳嗽：在两肩胛骨之间用力拍 5 下，然后从背后在肚脐上方向内向上压 5 次。重复。",
    bn: "এখনই কাউকে 15 বা 112 নম্বরে ফোন করতে বলুন। মানুষটি কথা বলতে বা কাশতে না পারলে: পিঠে দুই কাঁধের মাঝে 5 বার জোরে চাপড় দিন, তারপর পেছন থেকে নাভির ওপরে ভেতরে ও ওপরের দিকে 5 বার চাপ দিন। আবার করুন।",
    ta: "இப்போதே 15 அல்லது 112-ஐ அழைக்கச் சொல்லுங்கள். அவரால் பேசவோ இருமவோ முடியாவிட்டால்: முதுகில் தோள்களுக்கு இடையே 5 முறை பலமாகத் தட்டவும், பின்னர் பின்னால் நின்று தொப்புளுக்கு மேலே உள்ளேயும் மேலேயும் 5 முறை அழுத்தவும். மீண்டும் செய்யவும்.",
  },
  courant: {
    en: "Do not touch the person: switch off the power first. Then call 18 or 112, even if they seem fine.",
    es: "No toque a la persona: corte primero la corriente. Después llame al 18 o al 112, aunque parezca estar bien.",
    pt: "Não toque na pessoa: desligue primeiro a corrente. Depois ligue para o 18 ou o 112, mesmo que pareça estar bem.",
    ar: "لا تلمس الشخص: اقطع الكهرباء أولاً. ثم اتصل بالرقم 18 أو 112 حتى لو بدا بخير.",
    zh: "不要碰触电的人：先切断电源。然后拨打 18 或 112，即使他看起来没事。",
    bn: "মানুষটিকে ছোঁবেন না: আগে বিদ্যুৎ বন্ধ করুন। তারপর 18 বা 112 নম্বরে ফোন করুন, তাকে ভালো মনে হলেও।",
    ta: "அவரைத் தொட வேண்டாம்: முதலில் மின்சாரத்தை நிறுத்தவும். பின்னர், அவர் நலமாகத் தெரிந்தாலும், 18 அல்லது 112-ஐ அழைக்கவும்.",
  },
  vie: {
    en: "Call 15 or 112 now and put the phone on speaker. Give the address of the restaurant first. Do what they tell you and do not leave the person alone.",
    es: "Llame al 15 o al 112 ahora y ponga el altavoz. Diga primero la dirección del restaurante. Haga lo que le digan y no deje sola a la persona.",
    pt: "Ligue já para o 15 ou o 112 e ponha em alta-voz. Diga primeiro a morada do restaurante. Faça o que lhe disserem e não deixe a pessoa sozinha.",
    ar: "اتصل الآن بالرقم 15 أو 112 وشغّل مكبر الصوت. قل أولاً عنوان المطعم. افعل ما يقولونه لك ولا تترك الشخص وحده.",
    zh: "马上拨打 15 或 112，打开免提。先说餐馆的地址。按照他们说的做，不要让病人一个人。",
    bn: "এখনই 15 বা 112 নম্বরে ফোন করুন এবং স্পিকার চালু করুন। আগে রেস্টুরেন্টের ঠিকানা বলুন। তারা যা বলে তাই করুন, মানুষটিকে একা রাখবেন না।",
    ta: "இப்போதே 15 அல்லது 112-ஐ அழைத்து ஸ்பீக்கரை இயக்கவும். முதலில் உணவகத்தின் முகவரியைச் சொல்லவும். அவர்கள் சொல்வதைச் செய்யவும், அவரைத் தனியாக விட வேண்டாம்.",
  },
  agression: {
    en: "Get away and stay safe. Call 17 or 112. If you cannot speak, send a text message to 114.",
    es: "Aléjese y póngase a salvo. Llame al 17 o al 112. Si no puede hablar, envíe un SMS al 114.",
    pt: "Afaste-se e fique em segurança. Ligue para o 17 ou o 112. Se não puder falar, envie um SMS para o 114.",
    ar: "ابتعد وابقَ في أمان. اتصل بالرقم 17 أو 112. إذا لم تستطع الكلام، أرسل رسالة نصية إلى 114.",
    zh: "离开并确保自己安全。拨打 17 或 112。如果不能说话，请发短信到 114。",
    bn: "দূরে সরে নিরাপদ জায়গায় যান। 17 বা 112 নম্বরে ফোন করুন। কথা বলতে না পারলে 114 নম্বরে এসএমএস পাঠান।",
    ta: "விலகிப் பாதுகாப்பாக இருங்கள். 17 அல்லது 112-ஐ அழைக்கவும். பேச முடியாவிட்டால் 114-க்கு குறுஞ்செய்தி அனுப்பவும்.",
  },
};

/** Les gestes de tous les jours : la question française mène déjà à son guide. Le plus précis d'abord. */
const GESTES: readonly { fr: string; si: Phrases }[] = [
  {
    fr: "j'ai oublié de pointer",
    si: {
      en: "forg[oe]t\\w* to (?:clock|punch|check)(?: in| out)?|(?:did not|didn t) clock (?:in|out)|missed (?:a |my )?clock\\w*",
      es: "olvid\\w* fichar",
      pt: "esqueci\\w* (?:me )?(?:de )?(?:picar|bater|marcar) (?:o )?ponto",
      ar: "نسيت (?:البصمة|تسجيل الدخول|تسجيل الحضور|تسجيل الخروج)",
      zh: "忘(?:记|了)?打卡|没打卡|漏打卡",
      bn: "হাজিরা দিতে ভুলে",
    },
  },
  {
    fr: "j'ai perdu mon téléphone",
    si: {
      en: "(?:lost|stole|stolen) (?:my )?(?:cell |mobile )?phone|phone (?:is |was |has been )?(?:lost|stolen)",
      es: "(?:perdid\\w*|perdi|robado|robaron) (?:el|mi) (?:telefono|movil|celular)",
      pt: "(?:perdi|roubaram) (?:me )?o (?:meu )?(?:telefone|telemovel|celular)",
      ar: "(?:ضاع|ضيعت|سرق) هاتفي|فقدت هاتفي",
      zh: "手机(?:丢|被偷|不见)|丢了手机",
      bn: "ফোন হারিয়ে",
      ta: "போன் தொலைந்|தொலைபேசி தொலைந்",
    },
  },
  {
    fr: "j'ai oublié mon mot de passe",
    si: {
      en: "(?:forg[oe]t\\w*|lost|change|reset|don t know) (?:my |the )?password|password (?:does not|doesn t|is not|isn t) work\\w*",
      es: "olvid\\w* (?:mi |la )?contrasena|cambiar (?:mi |la )?contrasena",
      pt: "(?:esqueci\\w*|mudar|perdi) (?:me )?(?:da |a )?(?:minha )?(?:senha|palavra passe)",
      ar: "نسيت كلمة (?:السر|المرور)|تغيير كلمة (?:السر|المرور)",
      zh: "忘(?:记|了)?密码|修改密码|改密码|密码忘",
      bn: "পাসওয়ার্ড ভুলে",
      ta: "கடவுச்சொல் மறந்",
    },
  },
  {
    fr: "demander un acompte",
    si: {
      en: "(?:salary|wages?|pay|money) (?:in )?advance|advance (?:on|of|for|from) (?:my )?(?:salary|wages?|pay)|(?:need|want) (?:an |some )?advance",
      es: "(?:un )?(?:adelanto|anticipo)(?: de| del)?(?: mi)?(?: sueldo| salario| nomina)?",
      pt: "adiantamento|um vale(?= $| (?:do|de|no) )",
      ar: "سلفة|دفعة مسبقة|تسبيق",
      zh: "预支|预付工资|借支|提前(?:发|拿)工资",
      bn: "অগ্রিম (?:বেতন|টাকা)|বেতন অগ্রিম",
      ta: "முன்பணம்|அட்வான்ஸ்",
    },
  },
  {
    fr: "où est ma fiche de paie",
    si: {
      en: "(?:my |the )?(?:pay ?slips?|pay ?stubs?|pay ?checks?|salary slips?|wage slips?)|where is my (?:salary|pay|wages)|see my (?:salary|pay|wages)",
      es: "(?:mi|la|una) nomina|recibo de (?:sueldo|salario)|hoja de pago",
      pt: "recibo de (?:vencimento|salario|ordenado)|(?:holerite|contracheque)|folha de (?:salario|pagamento)",
      ar: "(?:قسيمة|كشف|ورقة) (?:ال)?رات(?:ب|بي)|قسيمة الأجر|كشف راتبي",
      zh: "工资单|工资条|薪水单|薪資單|工資單",
      bn: "বেতনের (?:স্লিপ|কাগজ|রশিদ)|পে ?স্লিপ",
      ta: "சம்பள (?:சீட்டு|ரசீது|ஸ்லிப்)|பே ?ஸ்லிப்",
    },
  },
  {
    fr: "je suis malade",
    si: {
      en: "(?:i am|i m|im|feel|feeling|am) (?:\\w+ )?(?:sick|ill|unwell)|sick (?:leave|note|today|day)|doctor s? ?note|not feeling well",
      es: "(?:estoy|me siento) (?:enferm[oa]|mal)|baja (?:medica|por enfermedad)",
      pt: "(?:estou|sinto me) (?:doente|mal)|baixa medica|atestado medico",
      ar: "أنا مريض|أنا مريضة|انا مريض|إجازة مرضية|شهادة طبية",
      zh: "生病|病了|病假|不舒服",
      bn: "আমি অসুস্থ|অসুস্থ|অসুখ",
      ta: "உடம்பு சரியில்லை|உடல்நிலை சரியில்லை|நோய்",
    },
  },
  {
    fr: "je vais être en retard",
    si: {
      en: "(?:i am|i m|im|be|running|will be|arrive|come) late",
      es: "(?:llego|llegare|voy a llegar|llegar) tarde",
      pt: "(?:vou chegar|estou|chego) atrasad\\w*",
      ar: "سأتأخر|متأخر|راح أتأخر",
      zh: "迟到|晚到|遲到",
      bn: "দেরি (?:হবে|হচ্ছে|করব)",
      ta: "தாமதம்|லேட் ஆக",
    },
  },
  {
    fr: "demander un congé",
    si: {
      en: "(?:want|need|ask\\w*|request|take|book|have|get) (?:for )?(?:a |an |some |my )?(?:holidays?|days? off|time off|vacations?|annual leave|paid leave|leave)|(?:days? off|time off|leave) request",
      es: "(?:quiero|pedir|necesito|solicitar|tomar) (?:unas |mis |un )?(?:vacaciones|dias? libres?|dias? de descanso)",
      pt: "(?:quero|pedir|preciso de|marcar|tirar) (?:as )?(?:minhas )?(?:ferias|folga|um dia de folga)",
      ar: "(?:أريد|اريد|طلب|أطلب|بدي) (?:إجازة|عطلة|يوم راحة)|إجازة سنوية",
      zh: "请假|休假|请.{0,3}假|年假|請假",
      bn: "ছুটি (?:চাই|দরকার|নিতে|লাগবে)",
      ta: "விடுமுறை|லீவு",
    },
  },
  {
    fr: "comment pointer",
    si: {
      en: "(?:how .*|can t |cannot |where .*|to )(?:clock|punch|check) (?:in|out)|start my shift",
      es: "(?:como|donde) (?:ficho|fichar|fichamos)|no puedo fichar",
      pt: "(?:como|onde) .*(?:picar|bater|marcar) (?:o )?ponto",
      ar: "(?:كيف|أين) (?:أسجل|اسجل) (?:الحضور|الدخول)",
      zh: "(?:怎么|如何|怎样|哪里|不能|无法)打卡",
      bn: "হাজিরা (?:কিভাবে|কীভাবে)|(?:কিভাবে|কীভাবে) হাজিরা",
    },
  },
  {
    fr: "où est mon contrat",
    si: {
      en: "(?:where|see|find|sign|read) .*my (?:work )?contract",
      es: "(?:donde|ver|firmar) .*contrato",
      pt: "(?:onde|ver|assinar) .*contrato",
      ar: "(?:أين|اين) عقد|عقد عملي|عقد العمل",
      zh: "(?:我的|劳动|工作|签)合同",
      bn: "(?:আমার|কাজের) (?:চুক্তি|কন্ট্রাক্ট)",
      ta: "ஒப்பந்தம்",
    },
  },
  {
    fr: "faire le planning de la semaine",
    si: {
      en: "(?:make|create|build|do|prepare|publish) (?:the |a |my team s? ?)?(?:weekly )?(?:schedule|rota|roster|planning)",
      es: "(?:hacer|crear|preparar) (?:el|los|un) (?:horarios?|turnos?)",
      pt: "(?:fazer|criar|preparar) (?:o |os |um )?(?:horarios?|turnos?|escala)",
      ar: "(?:إنشاء|عمل|إعداد) جدول",
      zh: "(?:怎么|如何|做|安排)排班|制作班表|(?:怎么|如何)安排班",
    },
  },
  {
    fr: "quand est-ce que je travaille",
    si: {
      en: "(?:when|what time|what days?|which days?) (?:do|am|will|should) i (?:work\\w*|start|finish|come)|(?:see|where is|find|show|check)(?: me)? my (?:work )?(?:schedule|shifts?|rota|roster|hours)|my (?:next )?shifts?",
      es: "(?:cuando|a que hora|que dias?) (?:trabajo|empiezo|entro|salgo|termino)|(?:mi|mis) (?:horarios?|turnos?)",
      pt: "(?:quando|a que horas?|que dias?) (?:e que )?(?:eu )?(?:trabalho|comeco|entro|saio)|(?:o meu|os meus|meu|meus) (?:horarios?|turnos?|escala)",
      ar: "متى أعمل|متى اعمل|جدول (?:عملي|العمل|دوامي)|(?:أين|اين) جدولي|جدولي",
      zh: "(?:什么时候|几点|哪天|哪几天)(?:我)?(?:上班|工作|下班)|我的(?:班表|排班|上班时间)|明天上班",
      bn: "(?:কখন|কবে) (?:আমার )?কাজ|আমার (?:শিডিউল|রুটিন|ডিউটি)",
      ta: "(?:எப்போது|எப்ப) வேலை|என் (?:வேலை நேரம்|ஷிப்ட்)|வேலை நேரம்",
    },
  },
  {
    fr: "ajouter un salarié",
    si: {
      en: "(?:add|create|register|invite|hire) (?:a |an |the |my )?(?:new )?(?:employees?|staff(?: member)?|workers?|team members?)",
      es: "(?:anadir|agregar|crear|contratar) (?:a )?(?:un |una )?(?:nuev[oa] )?(?:emplead[oa]|trabajador\\w*)",
      pt: "(?:adicionar|criar|contratar) (?:um |uma )?(?:nov[oa] )?(?:empregad[oa]|funcionari[oa]|trabalhador\\w*)",
      ar: "إضافة موظف|اضافة موظف|أضيف موظف",
      zh: "(?:添加|增加|新增|加|录入)(?:新)?员工|新员工",
    },
  },
  {
    fr: "passer une commande à un fournisseur",
    si: {
      en: "(?:how .*|place|make|send|create) (?:an |a |to )?(?:order|orders) ?(?:from|to|with)?|order (?:from|to) (?:a |the |my )?suppliers?",
      es: "(?:hacer|enviar|crear) (?:un )?pedido|pedir al proveedor",
      pt: "(?:fazer|enviar|criar) (?:uma )?encomenda|encomendar (?:ao|a um) fornecedor",
      ar: "طلب(?:ية)? من (?:ال)?مورد|إرسال طلب",
      zh: "(?:怎么|如何|向供应商)(?:订货|下单|订购)|给供应商下单",
    },
  },
  {
    fr: "où sont les factures",
    si: {
      en: "(?:where|see|find|show|scan|add|upload) .*invoices?",
      es: "(?:donde|ver|anadir) .*facturas?",
      pt: "(?:onde|ver|adicionar) .*(?:faturas?|notas fiscais)",
      ar: "(?:أين|اين) (?:ال)?فواتير|إضافة فاتورة",
      zh: "(?:发票|账单)(?:在哪|哪里)|(?:上传|添加|查看)发票",
    },
  },
  {
    fr: "imprimer une étiquette",
    si: {
      en: "print\\w* (?:a |an |the |some |food |date )*labels?|make (?:a )?labels?",
      es: "imprimir (?:una |la |las )?etiquetas?",
      pt: "imprimir (?:uma |a |as )?etiquetas?",
      ar: "طباعة (?:ال)?(?:ملصق|ملصقات|بطاقة)",
      zh: "打印标签|印标签|列印標籤",
      bn: "লেবেল (?:প্রিন্ট|ছাপা)",
      ta: "லேபிள்",
    },
  },
  {
    fr: "noter la température du frigo",
    si: {
      en: "(?:record|write|note|enter|log|take|check|add) (?:the |a )?(?:fridge |freezer )?temperatures?",
      es: "(?:anotar|registrar|tomar|apuntar) (?:la |las )?temperaturas?",
      pt: "(?:anotar|registar|registrar|tirar) (?:a |as )?temperaturas?",
      ar: "تسجيل (?:درجة )?(?:ال)?حرارة",
      zh: "(?:记录|登记|填写|量)(?:冰箱)?温度",
      bn: "তাপমাত্রা",
      ta: "வெப்பநிலை",
    },
  },
  {
    fr: "signaler une panne",
    si: {
      en: "(?:fridge|freezer|oven|dishwasher|machine|fryer|hood|stove|cold room|ice machine|equipment|printer|tablet) .*(?:broken|broke|not working|doesn t work|does not work|stopped|out of order|isn t working)|(?:broken|report a (?:broken|breakdown)) .*(?:fridge|freezer|oven|dishwasher|machine|fryer|hood|stove|equipment)?|report a (?:problem|breakdown)",
      es: "(?:nevera|frigorifico|horno|lavavajillas|maquina|freidora|congelador) .*(?:rot[oa]|no funciona|averiad[oa]|estropead[oa])",
      pt: "(?:frigorifico|geladeira|forno|maquina|fritadeira|congelador) .*(?:avariad[oa]|nao funciona|partid[oa]|quebrad[oa]|estragad[oa])",
      ar: "(?:الثلاجة|الفرن|الغسالة|الآلة|المجمد) .*(?:معطل|معطلة|لا تعمل|لا يعمل|خربان|خربانة)",
      zh: "(?:冰箱|冰柜|烤箱|洗碗机|机器|炸炉|炉子|设备)(?:坏|不工作|故障|不能用)",
      bn: "(?:ফ্রিজ|ওভেন|মেশিন) (?:নষ্ট|কাজ করছে না)",
      ta: "(?:பிரிட்ஜ்|ஃப்ரிட்ஜ்|மெஷின்|அடுப்பு) வேலை செய்யவில்லை",
    },
  },
];

/** Reconnu, mais la suite se lit en français. */
const COMPRIS: Record<Langue, (fr: string) => string> = {
  en: (fr) =>
    `We understood: « ${fr} ». The answer below is in French: open altair.paris in Chrome, its menu can translate the page.`,
  es: (fr) =>
    `Hemos entendido: « ${fr} ». La respuesta de abajo está en francés: abra altair.paris en Chrome, su menú puede traducir la página.`,
  pt: (fr) =>
    `Percebemos: « ${fr} ». A resposta em baixo está em francês: abra altair.paris no Chrome, o menu dele pode traduzir a página.`,
  ar: (fr) => `فهمنا: « ${fr} ». الجواب أدناه بالفرنسية: افتح altair.paris في Chrome، ويمكنك ترجمة الصفحة من قائمته.`,
  zh: (fr) => `我们的理解是：« ${fr} »。下面的回答是法语：用 Chrome 打开 altair.paris，在菜单里可以翻译网页。`,
  bn: (fr) =>
    `আমরা বুঝেছি: « ${fr} »। নিচের উত্তর ফরাসি ভাষায়: Chrome-এ altair.paris খুলুন, মেনু থেকে পাতাটি অনুবাদ করা যায়।`,
  ta: (fr) =>
    `எங்களுக்குப் புரிந்தது: « ${fr} ». கீழே உள்ள பதில் பிரெஞ்சில் உள்ளது: Chrome-இல் altair.paris திறந்து, மெனுவில் பக்கத்தை மொழிபெயர்க்கலாம்.`,
};

/** La langue seule est reconnue (à son écriture) : dire quoi faire, plutôt que « rien trouvé » en français. */
const PAS_COMPRIS: Record<Langue, string> = {
  en: "We did not understand your question. ALTAIR is in French: open altair.paris in Chrome, its menu can translate the page, or ask your manager. If someone is in danger, call 112.",
  es: "No hemos entendido su pregunta. ALTAIR está en francés: abra altair.paris en Chrome, su menú puede traducir la página, o pregunte a su responsable. Si alguien está en peligro, llame al 112.",
  pt: "Não percebemos a sua pergunta. O ALTAIR está em francês: abra altair.paris no Chrome, o menu dele pode traduzir a página, ou pergunte ao seu responsável. Se alguém estiver em perigo, ligue para o 112.",
  ar: "لم نفهم سؤالك. تطبيق ALTAIR بالفرنسية: افتح altair.paris في Chrome، ويمكنك ترجمة الصفحة من قائمته، أو اسأل مسؤولك. إذا كان أحد في خطر، اتصل بالرقم 112.",
  zh: "我们没有看懂您的问题。ALTAIR 是法语的：用 Chrome 打开 altair.paris，在菜单里可以翻译网页，或者问您的负责人。如果有人有危险，请拨打 112。",
  bn: "আমরা আপনার প্রশ্ন বুঝতে পারিনি। ALTAIR ফরাসি ভাষায়: Chrome-এ altair.paris খুলে মেনু থেকে পাতাটি অনুবাদ করুন, অথবা আপনার ম্যানেজারকে জিজ্ঞাসা করুন। কেউ বিপদে থাকলে 112 নম্বরে ফোন করুন।",
  ta: "உங்கள் கேள்வி எங்களுக்குப் புரியவில்லை. ALTAIR பிரெஞ்சில் உள்ளது: Chrome-இல் altair.paris திறந்து, மெனுவில் பக்கத்தை மொழிபெயர்க்கவும், அல்லது உங்கள் மேலாளரிடம் கேளுங்கள். யாராவது ஆபத்தில் இருந்தால் 112-ஐ அழைக்கவும்.",
};
const ECRITURES: readonly [Langue, RegExp][] = [
  ["ar", /\p{Script=Arabic}{2}/u],
  ["zh", /\p{Script=Han}{2}/u],
  ["bn", /\p{Script=Bengali}{2}/u],
  ["ta", /\p{Script=Tamil}{2}/u],
];
/** Petits mots qui trahissent la langue : trois différents, et un tiers de la question (CA17-17). Aucun n'est français. */
const PETITS_MOTS: readonly [Langue, RegExp][] = [
  [
    "en",
    /^(?:the|is|are|was|my|his|her|your|our|how|what|where|when|why|who|do|does|did|he|she|they|we|you|i|to|of|in|it|this|that|and|can|cannot|not|have|has|need|want|please|with|from|for|there|at|will|should|help)$/,
  ],
  [
    "pt",
    /^(?:onde|esta|estou|quero|preciso|meu|minha|nao|tenho|posso|como|um|uma|os|do|da|na|no|e|o|a|ele|ela|voce|quando|quanto|para|com|muito|isto|fazer|porque)$/,
  ],
  [
    "es",
    /^(?:donde|esta|estoy|quiero|necesito|mi|el|los|las|una|un|como|cuando|cuanto|para|con|no|tengo|puedo|hay|muy|del|al|yo|usted|ella|hacer|por|y|es)$/,
  ],
];
/** Des mots qu'on ne trouve que là : « no », « con », « para » seuls ne disent rien. */
const SURS: Partial<Record<Langue, RegExp>> = {
  en: /^(?:the|my|his|her|your|how|what|where|when|why|does|he|she|they|you|this|that|have|has|need|want|please|with|there|should|help)$/,
  pt: /^(?:onde|estou|quero|preciso|meu|minha|nao|tenho|voce|muito|isto|fazer|uma)$/,
  es: /^(?:donde|estoy|quiero|necesito|tengo|puedo|hay|cuando|cuanto|hacer|usted|los|las|una|el)$/,
};
function petitsMots(asked: string): Langue | undefined {
  const mots = asked.trim().split(" ");
  return PETITS_MOTS.map(([langue, re]) => {
    const lus = new Set(mots.filter((m) => re.test(m)));
    const surs = [...lus].filter((m) => SURS[langue]!.test(m)).length;
    return { langue, n: surs && lus.size >= 3 && lus.size * 3 >= mots.length ? lus.size + surs : 0 };
  })
    .filter((x) => x.n)
    .sort((a, b) => b.n - a.n)[0]?.langue;
}
const LATINES: ReadonlySet<Langue> = new Set(["en", "pt", "es"]);
/** Le portugais avant l'espagnol : « incendio na cozinha » a les mots des deux. */
const ORDRE: readonly Langue[] = ["en", "pt", "es", "ar", "zh", "bn", "ta"];

/** Sans accent ni voyelle brève ; en arabe, les écritures d'une même lettre se valent (« إجازة », « اجازه »). */
const lettres = (v: string) =>
  sansAccent(v)
    .replace(/[\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");

const compile = (si: Phrases) =>
  ORDRE.flatMap((l) => {
    const p = si[l] && lettres(si[l]);
    return p ? [[l, new RegExp(LATINES.has(l) ? ` (?:${p})(?= )` : p, "u")] as const] : [];
  });
const LUS = [
  ...DANGERS.map((d) => ({ fr: d.fr, danger: d.dit as Danger | null, si: compile(d.si) })),
  ...GESTES.map((g) => ({ fr: g.fr, danger: null, si: compile(g.si) })),
];

/** Un mot (« payslip ») ou une phrase d'une autre langue, en français ; null si rien n'est reconnu. */
export const versLeFrancais = (q: string): string | null => enFrancais(q) ?? autreLangue(q)?.fr ?? null;

/** La question comprise dans une autre langue que le français, ou null. */
export function autreLangue(q: string): Comprise | null {
  const asked = ` ${lettres(q.slice(0, 300))
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim()} `;
  if (asked.length < 4) return null;
  for (const { fr, danger, si } of LUS) {
    const langue = si.find(([, re]) => re.test(asked))?.[0];
    if (langue)
      return { langue, fr, danger: danger !== null, dit: danger ? CONSIGNES[danger][langue] : COMPRIS[langue](fr) };
  }
  const ecrite = ECRITURES.find(([, re]) => re.test(q))?.[0] ?? petitsMots(asked);
  return ecrite ? { langue: ecrite, fr: null, danger: false, dit: PAS_COMPRIS[ecrite] } : null;
}
