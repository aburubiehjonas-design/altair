/**
 * Réponses aux avis dans la langue du client (demande de Jonas du 25/12/2026), hors français et anglais. Textes fixes, sans
 * service payant : un seul ton, poli et chaleureux, dans chaque langue. La réponse ne répète rien de précis : elle remercie,
 * s'excuse ou invite à revenir. `retour` : avis mitigé (3 ★).
 */
import { graveAbroad, vitalAbroad } from "./grave-abroad";
import { detectReviewLanguage, REPLY_LANGUAGES, type ReplyLanguage } from "./review-language";

export type ForeignLanguage = Exclude<ReplyLanguage, "fr" | "en">;
export type ReplyKind = "negatif" | "retour" | "inviter" | "remercier";

interface Phrases {
  /** Salutation, avec le prénom quand l'usage le permet. */
  hello: (first: string | null) => string;
  signature: (est: string) => string;
  bodies: Record<ReplyKind, (est: string) => string>;
}

const named =
  (hello: string, end = ",") =>
  (first: string | null) =>
    `${hello}${first ? ` ${first}` : ""}${end}`;

export const FOREIGN: Record<ForeignLanguage, Phrases> = {
  es: {
    hello: named("Hola"),
    signature: (e) => `El equipo de ${e}`,
    bodies: {
      negatif: (e) =>
        `Gracias por tomarse el tiempo de escribirnos. Lamentamos sinceramente que su visita a ${e} no haya estado a la altura de sus expectativas. Hemos compartido sus comentarios con el equipo. Si lo desea, póngase en contacto con nosotros directamente: nos gustaría hablarlo con usted.`,
      retour: (e) =>
        `Gracias por compartir su experiencia en ${e}. Sus comentarios nos ayudan a mejorar. Si lo desea, díganos directamente qué habría hecho perfecta su visita.`,
      inviter: (e) =>
        `Muchas gracias por su opinión y por sus amables palabras para todo el equipo de ${e}. Será un placer volver a recibirle: la próxima vez, anímese a probar otro plato de la carta.`,
      remercier: (e) =>
        `Muchas gracias por su opinión y por sus amables palabras para todo el equipo de ${e}. Será un placer volver a recibirle muy pronto.`,
    },
  },
  it: {
    hello: named("Buongiorno"),
    signature: (e) => `Il team di ${e}`,
    bodies: {
      negatif: (e) =>
        `Grazie per aver dedicato del tempo a scriverci. Ci dispiace sinceramente che la Sua visita da ${e} non sia stata all'altezza delle aspettative. Abbiamo condiviso le Sue osservazioni con il team. Se lo desidera, ci contatti direttamente: ci farebbe piacere parlarne con Lei.`,
      retour: (e) =>
        `Grazie per aver condiviso la Sua esperienza da ${e}. Le Sue osservazioni ci aiutano a migliorare. Se lo desidera, ci dica direttamente che cosa avrebbe reso perfetta la Sua visita.`,
      inviter: (e) =>
        `Grazie mille per la Sua recensione e per le belle parole rivolte a tutto il team di ${e}. Saremo felici di accoglierLa di nuovo: la prossima volta, si lasci tentare da un altro piatto del menù.`,
      remercier: (e) =>
        `Grazie mille per la Sua recensione e per le belle parole rivolte a tutto il team di ${e}. Saremo felici di accoglierLa di nuovo molto presto.`,
    },
  },
  de: {
    hello: named("Guten Tag"),
    signature: (e) => `Ihr Team von ${e}`,
    bodies: {
      negatif: (e) =>
        `Vielen Dank, dass Sie sich die Zeit genommen haben, uns zu schreiben. Es tut uns aufrichtig leid, dass Ihr Besuch bei ${e} nicht Ihren Erwartungen entsprochen hat. Wir haben Ihre Anmerkungen an das Team weitergegeben. Wenn Sie möchten, kontaktieren Sie uns bitte direkt: Wir würden gerne mit Ihnen darüber sprechen.`,
      retour: (e) =>
        `Vielen Dank, dass Sie Ihre Erfahrung bei ${e} mit uns teilen. Ihre Anmerkungen helfen uns, besser zu werden. Wenn Sie möchten, sagen Sie uns gerne direkt, was Ihren Besuch perfekt gemacht hätte.`,
      inviter: (e) =>
        `Herzlichen Dank für Ihre Bewertung und die freundlichen Worte an das ganze Team von ${e}. Wir freuen uns darauf, Sie wieder bei uns begrüßen zu dürfen: Probieren Sie beim nächsten Mal gerne ein anderes Gericht von unserer Karte.`,
      remercier: (e) =>
        `Herzlichen Dank für Ihre Bewertung und die freundlichen Worte an das ganze Team von ${e}. Wir freuen uns darauf, Sie bald wieder bei uns begrüßen zu dürfen.`,
    },
  },
  pt: {
    hello: named("Olá"),
    signature: (e) => `A equipa de ${e}`,
    bodies: {
      negatif: (e) =>
        `Obrigado por ter dedicado algum tempo a escrever-nos. Lamentamos sinceramente que a sua visita a ${e} não tenha correspondido às suas expectativas. Partilhámos os seus comentários com a equipa. Se desejar, contacte-nos diretamente: gostaríamos de conversar consigo.`,
      retour: (e) =>
        `Obrigado por partilhar a sua experiência em ${e}. Os seus comentários ajudam-nos a melhorar. Se desejar, diga-nos diretamente o que teria tornado a sua visita perfeita.`,
      inviter: (e) =>
        `Muito obrigado pela sua avaliação e pelas palavras simpáticas para toda a equipa de ${e}. Teremos todo o gosto em voltar a receber a sua visita: da próxima vez, experimente outro prato da nossa carta.`,
      remercier: (e) =>
        `Muito obrigado pela sua avaliação e pelas palavras simpáticas para toda a equipa de ${e}. Esperamos por si muito em breve.`,
    },
  },
  nl: {
    hello: named("Hallo"),
    signature: (e) => `Het team van ${e}`,
    bodies: {
      negatif: (e) =>
        `Bedankt dat u de tijd heeft genomen om ons te schrijven. Het spijt ons oprecht dat uw bezoek aan ${e} niet aan uw verwachtingen heeft voldaan. We hebben uw opmerkingen met het team gedeeld. Neem gerust rechtstreeks contact met ons op: we bespreken het graag met u.`,
      retour: (e) =>
        `Bedankt voor het delen van uw ervaring bij ${e}. Uw opmerkingen helpen ons om beter te worden. Laat ons gerust rechtstreeks weten wat uw bezoek perfect zou hebben gemaakt.`,
      inviter: (e) =>
        `Hartelijk dank voor uw beoordeling en uw vriendelijke woorden voor het hele team van ${e}. We verwelkomen u graag opnieuw: probeer de volgende keer gerust een ander gerecht van onze kaart.`,
      remercier: (e) =>
        `Hartelijk dank voor uw beoordeling en uw vriendelijke woorden voor het hele team van ${e}. We verwelkomen u graag snel opnieuw.`,
    },
  },
  pl: {
    // Prénom au vocatif impossible à former à coup sûr : salutation sans prénom.
    hello: () => "Dzień dobry,",
    signature: (e) => `Zespół ${e}`,
    bodies: {
      negatif: (e) =>
        `Dziękujemy za poświęcony czas i Państwa opinię. Bardzo nam przykro, że wizyta w ${e} nie spełniła Państwa oczekiwań. Przekazaliśmy Państwa uwagi naszemu zespołowi. Zapraszamy do bezpośredniego kontaktu: chętnie o tym porozmawiamy.`,
      retour: (e) =>
        `Dziękujemy za podzielenie się wrażeniami z wizyty w ${e}. Państwa uwagi pomagają nam się rozwijać. Chętnie dowiemy się bezpośrednio od Państwa, co sprawiłoby, że wizyta byłaby idealna.`,
      inviter: (e) =>
        `Serdecznie dziękujemy za opinię i miłe słowa dla całego zespołu ${e}. Z przyjemnością ugościmy Państwa ponownie: następnym razem zachęcamy do spróbowania innego dania z naszej karty.`,
      remercier: (e) =>
        `Serdecznie dziękujemy za opinię i miłe słowa dla całego zespołu ${e}. Z przyjemnością ugościmy Państwa ponownie.`,
    },
  },
  ru: {
    hello: (first) => (first ? `Здравствуйте, ${first}!` : "Здравствуйте!"),
    signature: (e) => `Команда ${e}`,
    bodies: {
      negatif: (e) =>
        `Благодарим вас за то, что нашли время написать нам. Нам искренне жаль, что посещение ${e} не оправдало ваших ожиданий. Мы передали ваши замечания команде. Если хотите, свяжитесь с нами напрямую: мы будем рады обсудить это с вами.`,
      retour: (e) =>
        `Благодарим вас за отзыв о посещении ${e}. Ваши замечания помогают нам становиться лучше. Если хотите, напишите нам напрямую, что сделало бы ваш визит идеальным.`,
      inviter: (e) =>
        `Большое спасибо за ваш отзыв и добрые слова в адрес всей команды ${e}. Будем рады видеть вас снова: в следующий раз попробуйте другое блюдо из нашего меню.`,
      remercier: (e) =>
        `Большое спасибо за ваш отзыв и добрые слова в адрес всей команды ${e}. Будем рады видеть вас снова.`,
    },
  },
  zh: {
    hello: () => "您好！",
    signature: (e) => `${e} 团队`,
    bodies: {
      negatif: (e) =>
        `感谢您抽出时间给我们写下评价。对于您在 ${e} 的用餐体验未能达到预期，我们深表歉意。我们已将您的意见转达给团队。如果您愿意，欢迎直接与我们联系，我们很希望与您进一步沟通。`,
      retour: (e) =>
        `感谢您分享在 ${e} 的用餐体验。您的意见能帮助我们不断改进。如果您愿意，欢迎直接告诉我们，怎样做才能让您的体验更加完美。`,
      inviter: (e) =>
        `非常感谢您的评价，以及您对 ${e} 全体团队的赞美。我们期待再次为您服务，下次不妨尝试菜单上的其他菜品。`,
      remercier: (e) => `非常感谢您的评价，以及您对 ${e} 全体团队的赞美。期待您的再次光临。`,
    },
  },
  "zh-Hant": {
    hello: () => "您好！",
    signature: (e) => `${e} 團隊`,
    bodies: {
      negatif: (e) =>
        `感謝您抽空給我們寫下評論。對於您在 ${e} 的用餐體驗未能符合期待，我們深感抱歉。我們已將您的意見轉達給團隊。如果您願意，歡迎直接與我們聯絡，我們很希望與您進一步溝通。`,
      retour: (e) =>
        `感謝您分享在 ${e} 的用餐體驗。您的意見能幫助我們持續進步。如果您願意，歡迎直接告訴我們，怎樣做才能讓您的體驗更加完美。`,
      inviter: (e) =>
        `非常感謝您的評論，以及您對 ${e} 全體團隊的讚美。我們期待再次為您服務，下次不妨嘗試菜單上的其他餐點。`,
      remercier: (e) => `非常感謝您的評論，以及您對 ${e} 全體團隊的讚美。期待您再次光臨。`,
    },
  },
  ja: {
    hello: () => "こんにちは。",
    signature: (e) => `${e} スタッフ一同`,
    bodies: {
      negatif: (e) =>
        `お忙しい中、ご意見をお寄せいただきありがとうございます。${e} でのお時間がご期待に沿えなかったこと、心よりお詫び申し上げます。いただいたご意見はスタッフと共有いたしました。よろしければ、直接ご連絡ください。ぜひお話を伺えればと存じます。`,
      retour: (e) =>
        `${e} でのご感想をお寄せいただきありがとうございます。いただいたご意見は今後の改善に役立ててまいります。よろしければ、どのような点があればより良いひとときになったか、直接お聞かせください。`,
      inviter: (e) =>
        `嬉しいお言葉をいただき、誠にありがとうございます。${e} スタッフ一同、大変励みになります。次回はぜひ、別のお料理もお試しください。またのご来店を心よりお待ちしております。`,
      remercier: (e) =>
        `嬉しいお言葉をいただき、誠にありがとうございます。${e} スタッフ一同、大変励みになります。またのご来店を心よりお待ちしております。`,
    },
  },
  ko: {
    hello: () => "안녕하세요.",
    signature: (e) => `${e} 팀 드림`,
    bodies: {
      negatif: (e) =>
        `시간을 내어 의견을 남겨 주셔서 감사합니다. ${e} 방문이 기대에 미치지 못해 진심으로 죄송합니다. 남겨 주신 의견은 팀과 공유했습니다. 괜찮으시다면 저희에게 직접 연락해 주세요. 자세한 말씀을 듣고 싶습니다.`,
      retour: (e) =>
        `${e} 방문 경험을 공유해 주셔서 감사합니다. 남겨 주신 의견은 저희가 더 나아지는 데 큰 도움이 됩니다. 어떤 점이 있었다면 더 완벽한 방문이 되었을지 직접 알려 주시면 감사하겠습니다.`,
      inviter: (e) =>
        `소중한 리뷰와 따뜻한 말씀에 진심으로 감사드립니다. ${e} 팀 모두에게 큰 힘이 됩니다. 다음에 방문하시면 다른 메뉴도 꼭 드셔 보세요. 다시 뵙기를 기다리겠습니다.`,
      remercier: (e) =>
        `소중한 리뷰와 따뜻한 말씀에 진심으로 감사드립니다. ${e} 팀 모두에게 큰 힘이 됩니다. 다시 뵙기를 기다리겠습니다.`,
    },
  },
  ar: {
    hello: () => "مرحباً،",
    signature: (e) => `فريق ${e}`,
    bodies: {
      negatif: (e) =>
        `شكراً لكم على وقتكم وعلى كتابة رأيكم. نأسف بصدق لأن زيارتكم إلى ${e} لم تكن في مستوى توقعاتكم. لقد نقلنا ملاحظاتكم إلى الفريق. إذا رغبتم، يمكنكم التواصل معنا مباشرة، ويسعدنا أن نتحدث معكم.`,
      retour: (e) =>
        `شكراً لكم على مشاركة تجربتكم في ${e}. ملاحظاتكم تساعدنا على التحسن. إذا رغبتم، أخبرونا مباشرة بما كان سيجعل زيارتكم مثالية.`,
      inviter: (e) =>
        `شكراً جزيلاً على تقييمكم وعلى كلماتكم اللطيفة لكامل فريق ${e}. يسعدنا أن نستقبلكم من جديد، وفي المرة القادمة ندعوكم إلى تجربة طبق آخر من قائمتنا.`,
      remercier: (e) =>
        `شكراً جزيلاً على تقييمكم وعلى كلماتكم اللطيفة لكامل فريق ${e}. نتطلع إلى استقبالكم من جديد قريباً.`,
    },
  },
};

export const isForeign = (l: ReplyLanguage): l is ForeignLanguage => l !== "fr" && l !== "en";

/**
 * Faits graves dans ces langues (vol, malaise, insectes, racisme, double débit…) : la réponse attend une personne, comme pour
 * un avis en français. Débuts de mots sans accents pour l'alphabet latin, suites de caractères pour les autres.
 */
export const FOREIGN_GRAVE: Record<ForeignLanguage, RegExp> = {
  es: /\b(?:intoxic|vomit|diarrea|enferm|cucaracha|raton|ratas?\b|gusano|insecto|moho|caducad|podrid|alergi|celiac|hospital(?!it|id|ier)|ambulancia|urgencias|desmay|quemadura|herid|robaron|robad|robo\b|ladron|racis|discrimin|acos(?:o|a)|insult|amenaz|agred|golpe(?:o|aron)|polic|denunci|abogad|estafa|fraude|timo\b|reembols|cobraron (?:dos veces|el doble|de mas)|doble cargo|pollo crudo|pelos? en|(?:cristal|vidrio|plastico) en|borrach|drogad[oa]|drogas)/,
  it: /\b(?:intossic|vomit|diarrea|stat[oi] male|malat[oi]|scarafagg|top[oi]\b|ratt[oi]\b|verm[ei]\b|insett|muffa|scadut|marci[oa]\b|allergi|celiac|ospedale|ambulanza|pronto soccorso|svenut|ferit|bruciat[oa] (?:la|il|una)|rubat|furto|ladr[oi]\b|razzis|discrimin|molest|insult|minacc|aggred|polizia|carabinieri|denunci|avvocat|truff|frode|rimbors|addebitat[oi] due volte|doppio addebito|pollo crudo|capell[oi] n|(?:vetro|plastica) n|ubriac)/,
  de: /(?:vergift|\berbroch|\bubergeb|durchfall|\bkrank|kakerlak|\bmause?\b|\bratten?\b|\bwurm|\bmaden?\b|insekt|schimm?el|abgelaufen|verdorben|allergi|zoliakie|notarzt|krankenwagen|notaufnahme|ohnmacht|verletz|\b(?:mich|sich|hand|finger|mund|zunge|sohn|tochter) (?:\w+ )?verbrannt|gestohlen|\bdieb|diskriminier|rassis|belastig|beleidig|bedroh|angegriffen|\bgeschlagen|polizei|anwalt|\banzeige|betrug|betrog|abzocke|erstatt|doppelt (?:abgebucht|berechnet)|rohes (?:huhn|hahnchen|fleisch)|\bhaare? (?:im|in)|(?:glas|plastik)(?:splitter|stuck)|betrunken)/,
  pt: /\b(?:intoxic|vomit|diarreia|doente|baratas? (?:n[oa]s?|a andar|morta)\b|uma barata\b|ratos?\b|ratazana|larva|inseto|bolor|mofo|estragad|alergi|celiac|hospital(?!it|id|ier)|ambulancia|urgencia|desmai|queimadura|ferid|roubad|roubaram|roubo|furto|ladrao|racis|discrimin|assedi|insult|ameac|agredi|policia|queixa crime|advogad|burla|golpe\b|fraude|reembols|cobraram (?:duas vezes|a mais|em dobro)|frango cru|cabelos? n|(?:vidro|plastico) n|bebad)/,
  nl: /(?:voedselvergift|\bbraken|overgegeven|diarree|\bziek|kakkerlak|\bmuis|\bmuizen|\brat(?:ten)?\b|\bmaden|insect|schimmel|bedorven|allergi|coeliakie|ambulance|spoedeisend|flauwgevallen|\bgewond|\b(?:me|zich|hand|vinger|mond|tong|zoon|dochter) (?:\w+ )?verbrand|gestolen|\bdief|diefstal|discrimin|racis|geintimideerd|beledig|bedreig|aangevallen|geslagen|politie|advocaat|aangifte|oplicht|fraude|terugbetal|dubbel (?:afgeschreven|betaald|gerekend)|rauwe kip|\bhaar in|(?:glas|plastic) in|dronken)/,
  pl: /(?:zatru|wymiot|biegunk|\bchor(?:y|a|zy|ob)|karaluch|\bmysz|szczur|robak|\bmuch[ay] w|insekt|plesn|przeterminowan|zepsut|alergi|celiaki|szpital|karetk|zemdla|oparzen|\branny|ukrad|kradziez|zlodziej|rasis|dyskrymin|molest|obrazi|grozi|pobi|policj|prawnik|oszust|oszuka|zwrot pieniedzy|dwa razy (?:zaplac|pobra)|surowy kurczak|wlos(?:y|ow|em)?\b|(?:szklo|plastik) w|pijan)/,
  ru: /(?:отрав|рвот|тошн|понос|заболе|таракан|мыш[ьи]|крыс|черв|насеком|плесен|просроч|тухл|аллерг|целиак|больниц|скорую|скорая помощь|обморок|ожог|травм|украл|кража|воры|расис|дискримин|домога|оскорб|угрож|напал|ударил|полици|адвокат|обман|мошен|верн(?:уть|ите) деньги|дважды спис|сыр(?:ая|ую) куриц|волос|стекло в|пьян)/i,
  zh: /食物中毒|中毒|呕吐|吐了|腹泻|拉肚子|生病|蟑螂|老鼠|虫子|苍蝇|发霉|过期|变质|过敏|医院|救护车|晕倒|受伤|烫伤|被偷|偷了|小偷|歧视|种族|骚扰|辱骂|侮辱|威胁|打人|报警|警察|律师|诈骗|欺诈|骗|退款|多收|重复扣款|没熟|头发|玻璃/,
  "zh-Hant":
    /食物中毒|中毒|嘔吐|吐了|腹瀉|拉肚子|生病|蟑螂|老鼠|蟲|蒼蠅|發霉|過期|變質|過敏|醫院|救護車|暈倒|受傷|燙傷|被偷|偷了|小偷|歧視|種族|騷擾|辱罵|侮辱|威脅|打人|報警|警察|律師|詐騙|騙|退款|多收|重複扣款|沒熟|頭髮|玻璃/,
  ja: /食中毒|吐い|嘔吐|下痢|体調を崩|病気|ゴキブリ|ネズミ|虫が|カビ|賞味期限|腐っ|アレルギー|病院|救急|倒れ|けが|怪我|火傷|やけど|盗ま|盗難|スリに|泥棒|差別|人種|セクハラ|ハラスメント|侮辱|脅|暴力|殴|警察|弁護士|詐欺|騙|ぼったくり|返金|二重|生焼け|髪の毛|ガラス/,
  ko: /식중독|구토|토했|설사|아팠|바퀴벌레|쥐가|벌레|곰팡이|유통기한|상한|알레르기|병원|응급|구급차|쓰러|다쳤|화상|도난|훔|도둑|소매치기|차별|인종|성희롱|추행|모욕|욕설|협박|폭행|때렸|경찰|변호사|사기|바가지|환불|이중 ?결제|두 번 결제|덜 익|머리카락|유리/,
  ar: /تسمم|تقي[أؤ]|إسهال|مرضت|مريض|صرصور|صراصير|فأر|فئران|حشر|ديدان|عفن|منتهي الصلاحية|فاسد|حساسية|مستشفى|إسعاف|إغماء|جرح|حروق|سرق|(?:^|\s)لص|عنصري|تمييز|تحرش|إهانة|أهان|هدد|ضرب|شرطة|محام|احتيال|نصب|استرداد|مرتين من|نيء|شعر[ةه] في|زجاج/,
};

/** Allergie citée en bien dans un avis à 4 ou 5 ★ (« ils ont fait attention à mon allergie »). */
const ALLERGY =
  /\b(?:al{1,2}ergi\w*|coeliaki\w*|celiac\w*|celiaki\w*|zoliakie)|аллерг\p{L}*|целиак\p{L}*|过敏|過敏|アレルギー|알레르기|حساسية/giu;
/** Langues d'un autre alphabet, lues avec leurs propres signes ; les autres sont lues sans accents. */
const OTHER_SCRIPT = new Set<ForeignLanguage>(["zh", "zh-Hant", "ja", "ko", "ar", "ru"]);
const latin = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/g, "l").replace(/ß/g, "ss");

/**
 * Vrai si l'avis raconte un fait grave, dans une des langues connues. Toutes sont lues, pas seulement celle qui a été
 * reconnue : « Me cobraron dos veces » ressemble au portugais, et un avis de deux mots n'est reconnu dans aucune langue.
 */
export function foreignGrave(text: string, rating: number, language: ReplyLanguage | null = null): boolean {
  if (vitalAbroad(latin(text.toLowerCase())) || vitalAbroad(text.toLowerCase())) return true;
  const low = rating > 3 ? text.toLowerCase().replace(ALLERGY, " ") : text.toLowerCase();
  const raw = low.normalize("NFC").replace(/[\u064B-\u0652]/g, "");
  const plain = latin(low);
  const read = rating > 3 ? plain.replace(ALLERGY, " ") : plain;
  if (language && graveAbroad(OTHER_SCRIPT.has(language as ForeignLanguage) ? raw : read, rating, language))
    return true;
  return (Object.keys(FOREIGN_GRAVE) as ForeignLanguage[]).some((l) =>
    FOREIGN_GRAVE[l].test(OTHER_SCRIPT.has(l) ? raw : read),
  );
}

/**
 * Mêmes faits graves dans les langues étrangères sans textes de réponse (suédois, danois, turc, tchèque, hongrois, roumain,
 * catalan, grec, ukrainien, bulgare, hébreu, thaï, hindi, persan). Débuts de mots sans accents pour l'alphabet latin.
 */
const OTHER_GRAVE_LATIN =
  /\b(?:matforgift|krakt|krak(?:s|te)|kackerlack|ratt(?:a|or)\b|stulen|stulet|stal\b|tjuv|polis|allergisk|sjuk|bedrag|madforgift|opkast|kakerlak|stjal|tyv(?:eri)?\b|politi|syg(?:e)?\b|zehirlen|kustu|hamam ?boce|bocek|fare\b|calindi|hirsiz|irkci|dolandir|hastane|hastalan|sac cikti|otrav|otrava|zvrac|svab|mys\b|ukradl|zlodej|rasist|policie|nemocnic|podvod|vlas\b|\w*mergez|hany(?:t|as)|csotany|eger\b|ellop|tolvaj|rassz|rendor|korhaz|csal(?:o|as)|hajszal|intoxic|vomit|varsat|gandac|soarec|sobolan|furat|hot(?:i|ul)?\b|politia|spital|inselat|escarabat|panerola|rata\b|robat|lladre|estafa)/;
const OTHER_GRAVE =
  /δηλητηρ|εμετ|κατσαρίδ|ποντίκ|έκλεψ|κλέφτ|κλοπή|ρατσισ|αστυνομ|νοσοκομ|απάτη|τρίχα|отру[єїй]|отрут|блюва|нудот|тарган|миші|мишу|щур|вкра[лд]|крад|злоді|расис|поліц|полиц|лікарн|болниц|шахра|волос|натрав|повръщ|хлебарк|мишк|плъх|измам|косъм|הרעלת|הקא|מקק|ג'וק|עכבר|גנב|גזענ|משטרה|בית חולים|הונאה|שערה|อาหารเป็นพิษ|ท้องเสีย|อาเจียน|แมลงสาบ|หนู|ขโมย|เหยียด|ตำรวจ|โรงพยาบาล|โกง|เส้นผม|ज़हर|जहर|उल्टी|तिलचट्टा|कॉकरोच|चूहा|चोरी|नस्ल|पुलिस|अस्पताल|धोखा|مسمومیت|استفراغ|سوسک|موش|دزد|نژادپرست|پلیس|بیمارستان|کلاهبردار/u;

/** Fait grave dans une langue sans textes de réponse. Ces listes ne sont lues que pour ces langues. */
export const otherGrave = (text: string): boolean => {
  const low = text.toLowerCase();
  return (
    OTHER_GRAVE_LATIN.test(latin(low).replace(/ı/g, "i").replace(/ø/g, "o")) || OTHER_GRAVE.test(low.normalize("NFC"))
  );
};

/** Le sens de chaque réponse, en français : le restaurateur sait ce qui part en son nom, même en polonais ou en japonais. */
const MEANING: Record<ReplyKind, string> = {
  negatif:
    "Merci d'avoir pris le temps de nous écrire. Nous sommes sincèrement désolés que votre visite n'ait pas été à la hauteur de vos attentes. Nous avons partagé vos remarques avec l'équipe. Si vous le souhaitez, contactez-nous directement pour en parler.",
  retour:
    "Merci d'avoir partagé votre expérience. Vos remarques nous aident à progresser. Si vous le souhaitez, dites-nous directement ce qui aurait rendu votre visite parfaite.",
  inviter:
    "Merci beaucoup pour votre avis et vos mots aimables pour toute l'équipe. Nous serons ravis de vous accueillir à nouveau : la prochaine fois, laissez-vous tenter par un autre plat de la carte.",
  remercier:
    "Merci beaucoup pour votre avis et vos mots aimables pour toute l'équipe. Nous serons ravis de vous accueillir à nouveau.",
};
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Langue d'une réponse étrangère et son sens en français, ou null si elle est en français. `meaning` est null dès que le texte
 * n'est plus exactement celui d'ALTAIR (réponse modifiée, ou écrite à la main) : jamais une traduction supposée.
 */
export function replyInFrench(text: string | null | undefined): { language: string; meaning: string | null } | null {
  const lang = detectReviewLanguage(text);
  if (!text || !lang || lang === "fr") return null;
  const language = REPLY_LANGUAGES[lang];
  if (!isForeign(lang)) return { language, meaning: null };
  // Le nom du restaurant est au milieu du texte : les morceaux qui l'entourent doivent tous être là, et rien d'autre.
  const body = flat(text.split(/\n\s*\n/)[1] ?? "");
  const kind = (Object.keys(MEANING) as ReplyKind[]).find((k) => {
    const [before, after] = FOREIGN[lang].bodies[k]("\u0000").split("\u0000").map(flat) as [string, string];
    return body.startsWith(before) && body.endsWith(after) && body.length - before.length - after.length <= 120;
  });
  return { language, meaning: kind ? MEANING[kind] : null };
}
