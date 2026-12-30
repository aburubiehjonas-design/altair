/**
 * Les mots de Mon espace dans la langue de la personne (appli Planning, tour 224). Une appli des stores n'a pas de menu
 * « Traduire » : la personne reconnaît ici le mot français écrit sur l'écran, avec son dessin. Les mots français sont ceux des
 * boutons et des onglets, à la lettre (testé). Données pures.
 */
import type { Langue } from "@/lib/search/autre-langue";

export const LANGUES_AIDE: readonly (readonly [Langue, string])[] = [
  ["en", "English"],
  ["es", "Español"],
  ["pt", "Português"],
  ["ar", "العربية"],
  ["zh", "中文"],
  ["bn", "বাংলা"],
  ["ta", "தமிழ்"],
];

export type MotIcone =
  | "planning"
  | "pointer"
  | "arrivee"
  | "pause"
  | "reprise"
  | "depart"
  | "heures"
  | "absences"
  | "conge"
  | "repos"
  | "acompte"
  | "documents"
  | "paie"
  | "signer"
  | "moi"
  | "responsable"
  | "modifie"
  | "deconnexion";

export const MOTS: readonly ({ fr: string; icone: MotIcone } & Record<Langue, string>)[] = [
  {
    fr: "Planning",
    icone: "planning",
    en: "Work schedule",
    es: "Horario de trabajo",
    pt: "Horário de trabalho",
    ar: "جدول العمل",
    zh: "排班表",
    bn: "কাজের সময়সূচি",
    ta: "பணி அட்டவணை",
  },
  {
    fr: "Pointer",
    icone: "pointer",
    en: "Clock in and out",
    es: "Fichar",
    pt: "Marcar o ponto",
    ar: "تسجيل الحضور",
    zh: "打卡",
    bn: "হাজিরা দেওয়া",
    ta: "வருகையைப் பதிவு செய்தல்",
  },
  {
    fr: "Arrivée",
    icone: "arrivee",
    en: "I start work",
    es: "Empiezo a trabajar",
    pt: "Começo a trabalhar",
    ar: "أبدأ العمل",
    zh: "上班",
    bn: "কাজ শুরু",
    ta: "வேலை தொடக்கம்",
  },
  {
    fr: "Début de pause",
    icone: "pause",
    en: "My break starts",
    es: "Empieza mi pausa",
    pt: "Começa a minha pausa",
    ar: "بداية الاستراحة",
    zh: "开始休息",
    bn: "বিরতি শুরু",
    ta: "இடைவேளை தொடக்கம்",
  },
  {
    fr: "Fin de pause",
    icone: "reprise",
    en: "My break ends",
    es: "Termina mi pausa",
    pt: "Acaba a minha pausa",
    ar: "نهاية الاستراحة",
    zh: "休息结束",
    bn: "বিরতি শেষ",
    ta: "இடைவேளை முடிவு",
  },
  {
    fr: "Départ",
    icone: "depart",
    en: "I finish work",
    es: "Termino de trabajar",
    pt: "Acabo de trabalhar",
    ar: "أنهي العمل",
    zh: "下班",
    bn: "কাজ শেষ",
    ta: "வேலை முடிவு",
  },
  {
    fr: "Heures",
    icone: "heures",
    en: "Hours worked",
    es: "Horas trabajadas",
    pt: "Horas trabalhadas",
    ar: "ساعات العمل",
    zh: "工作时数",
    bn: "কাজের ঘণ্টা",
    ta: "வேலை செய்த நேரம்",
  },
  {
    fr: "Absences",
    icone: "absences",
    en: "Time off",
    es: "Ausencias",
    pt: "Ausências",
    ar: "الغياب والإجازات",
    zh: "请假",
    bn: "ছুটি ও অনুপস্থিতি",
    ta: "விடுப்பு",
  },
  {
    fr: "Congé payé",
    icone: "conge",
    en: "Paid holiday",
    es: "Vacaciones pagadas",
    pt: "Férias pagas",
    ar: "إجازة مدفوعة الأجر",
    zh: "带薪休假",
    bn: "বেতনসহ ছুটি",
    ta: "சம்பளத்துடன் விடுப்பு",
  },
  {
    fr: "Repos hebdomadaire",
    icone: "repos",
    en: "Weekly day off",
    es: "Día de descanso",
    pt: "Dia de folga",
    ar: "يوم الراحة الأسبوعي",
    zh: "每周休息日",
    bn: "সাপ্তাহিক ছুটির দিন",
    ta: "வார ஓய்வு நாள்",
  },
  {
    fr: "Acompte",
    icone: "acompte",
    en: "Part of my pay, early",
    es: "Anticipo del sueldo",
    pt: "Adiantamento do salário",
    ar: "سلفة على الراتب",
    zh: "预支工资",
    bn: "অগ্রিম বেতন",
    ta: "சம்பள முன்பணம்",
  },
  {
    fr: "Documents",
    icone: "documents",
    en: "Documents",
    es: "Documentos",
    pt: "Documentos",
    ar: "المستندات",
    zh: "文件",
    bn: "কাগজপত্র",
    ta: "ஆவணங்கள்",
  },
  {
    fr: "Fiche de paie",
    icone: "paie",
    en: "Payslip",
    es: "Nómina",
    pt: "Recibo de salário",
    ar: "كشف الراتب",
    zh: "工资单",
    bn: "বেতনের স্লিপ",
    ta: "சம்பளச் சீட்டு",
  },
  {
    fr: "Signer",
    icone: "signer",
    en: "Sign",
    es: "Firmar",
    pt: "Assinar",
    ar: "توقيع",
    zh: "签字",
    bn: "সই করা",
    ta: "கையொப்பமிடுதல்",
  },
  {
    fr: "Moi",
    icone: "moi",
    en: "My details",
    es: "Mis datos",
    pt: "Os meus dados",
    ar: "معلوماتي",
    zh: "我的资料",
    bn: "আমার তথ্য",
    ta: "என் விவரங்கள்",
  },
  {
    fr: "Responsable",
    icone: "responsable",
    en: "Manager",
    es: "Jefe",
    pt: "Chefe",
    ar: "المسؤول",
    zh: "负责人",
    bn: "ম্যানেজার",
    ta: "மேலாளர்",
  },
  {
    fr: "Modifié",
    icone: "modifie",
    en: "Changed",
    es: "Cambiado",
    pt: "Alterado",
    ar: "تم تغييره",
    zh: "已更改",
    bn: "বদলানো হয়েছে",
    ta: "மாற்றப்பட்டது",
  },
  {
    fr: "Déconnexion",
    icone: "deconnexion",
    en: "Log out",
    es: "Cerrar sesión",
    pt: "Terminar sessão",
    ar: "تسجيل الخروج",
    zh: "退出登录",
    bn: "লগ আউট",
    ta: "வெளியேறுதல்",
  },
];

/** Titre, puis comment poser une question et faire traduire toute l'appli. Aucun engagement : un doute se demande. */
export const AIDE_LANGUE: Record<Langue, { titre: string; texte: string }> = {
  en: {
    titre: "The words on your screen",
    texte:
      "You can write your question above in English. To translate every page, open altair.paris in Chrome, then use its menu. Before you sign, ask someone to explain the document.",
  },
  es: {
    titre: "Las palabras de su pantalla",
    texte:
      "Puede escribir su pregunta arriba en español. Para traducir todas las páginas, abra altair.paris en Chrome y use su menú. Antes de firmar, pida que le expliquen el documento.",
  },
  pt: {
    titre: "As palavras do seu ecrã",
    texte:
      "Pode escrever a sua pergunta em cima, em português. Para traduzir todas as páginas, abra altair.paris no Chrome e use o menu dele. Antes de assinar, peça que lhe expliquem o documento.",
  },
  ar: {
    titre: "كلمات شاشتك",
    texte:
      "يمكنك كتابة سؤالك في الأعلى بالعربية. لترجمة كل الصفحات، افتح altair.paris في Chrome ثم استعمل قائمته. قبل التوقيع، اطلب من أحد أن يشرح لك المستند.",
  },
  zh: {
    titre: "屏幕上的词",
    texte:
      "您可以在上面用中文提问。要翻译所有页面，请用 Chrome 打开 altair.paris，再使用它的菜单。签字之前，请别人给您讲解文件。",
  },
  bn: {
    titre: "আপনার স্ক্রিনের শব্দগুলো",
    texte:
      "উপরে বাংলায় প্রশ্ন লিখতে পারেন। সব পাতা অনুবাদ করতে Chrome-এ altair.paris খুলুন, তারপর তার মেনু ব্যবহার করুন। সই করার আগে কাউকে কাগজটি বুঝিয়ে দিতে বলুন।",
  },
  ta: {
    titre: "உங்கள் திரையில் உள்ள சொற்கள்",
    texte:
      "மேலே தமிழில் உங்கள் கேள்வியை எழுதலாம். எல்லாப் பக்கங்களையும் மொழிபெயர்க்க, Chrome-இல் altair.paris திறந்து அதன் மெனுவைப் பயன்படுத்துங்கள். கையொப்பமிடும் முன் ஆவணத்தை விளக்கச் சொல்லுங்கள்.",
  },
};

/** « ?langue=bn » : une langue connue, sinon rien. */
export const langueAide = (v: unknown): Langue | null => LANGUES_AIDE.find(([l]) => l === v)?.[0] ?? null;
