/**
 * Xiaohongshu (Marketing, v0.791) : règles pures, utilisées par l'écran et par le serveur. Aucun appel à Xiaohongshu :
 * la plateforme n'ouvre ni la publication ni les commentaires aux logiciels (vérifié le 22/12/2026, voir
 * INTEGRATION_REGISTRY.md) et ferme les comptes tenus par un robot. ALTAIR prépare, une personne publie.
 * Les faits (prix, horaires, adresse, fermetures) viennent d'ALTAIR ; un fait absent n'est pas écrit.
 */
import { dayRanges } from "@/lib/reservations/closed-ranges";
import { parisDay, parisInstant, parisTime, addDaysIso } from "@/lib/social/rules";

export const TITLE_MAX = 20;
export const BODY_MAX = 1000;
export const PHOTOS_MAX = 18;
export const TAGS_MAX = 10;
export const CREATOR_SITE = "https://creator.xiaohongshu.com/";
export const FIRST_COMMENT = "有问题可以在评论区问我们，我们用中文回复。";
export const FIRST_COMMENT_FR = "Posez vos questions ici, nous répondons en chinois.";

export const STATUSES = {
  a_valider: { label: "À valider", tone: "warning" },
  prete: { label: "Prête", tone: "info" },
  programmee: { label: "Programmée sur Xiaohongshu", tone: "success" },
  publiee: { label: "Publiée", tone: "success" },
  annulee: { label: "Annulée", tone: "neutral" },
} as const;
export type XhsStatus = keyof typeof STATUSES;

export const KINDS = [
  { code: "plat", label: "Un plat" },
  { code: "menu", label: "Un menu" },
  { code: "soiree", label: "Une soirée" },
  { code: "fermeture", label: "Une fermeture" },
  { code: "ambiance", label: "Le restaurant" },
] as const;
export type XhsKind = (typeof KINDS)[number]["code"];
export const isKind = (v: unknown): v is XhsKind => KINDS.some((k) => k.code === v);

export const EVENTS = [
  { code: "jazz", fr: "soirée jazz en direct", zh: "现场爵士之夜", what: "来听现场爵士", tag: "#爵士乐" },
  { code: "concert", fr: "concert en direct", zh: "现场音乐之夜", what: "来听现场音乐", tag: "#现场音乐" },
  { code: "dj", fr: "soirée DJ", zh: "DJ 之夜", what: "来听 DJ 现场", tag: "#DJ" },
  { code: "vins", fr: "dégustation de vins", zh: "葡萄酒品鉴之夜", what: "来品尝葡萄酒", tag: "#法国红酒" },
  { code: "karaoke", fr: "soirée karaoké", zh: "卡拉OK之夜", what: "来唱卡拉OK", tag: "#卡拉OK" },
  { code: "match", fr: "match sur écran", zh: "球赛之夜", what: "来看球赛直播", tag: "#看球" },
] as const;

/* ──────────────── Faits du restaurant ──────────────── */

export interface XhsFacts {
  paris: boolean;
  /** Cuisine française certaine (type d'établissement) ; sinon on écrit seulement « restaurant ». */
  french: boolean;
  address: string | null;
  hoursZh: string | null;
  hoursFr: string | null;
  /** Prix du plat le moins cher et du plus cher, en euros. */
  mains: { min: string; max: string } | null;
  menuZh: boolean;
  alipay: boolean;
  /** Fermetures à venir (jours AAAA-MM-JJ). */
  closedDays: string[];
}

export const isParis = (postalCode: string | null | undefined, city: string | null | undefined) =>
  /^75\d{3}$/.test((postalCode ?? "").trim()) || /^paris\b/i.test((city ?? "").trim());
/** Types d'établissement dont la cuisine est française à coup sûr. */
export const FRENCH_STYLES: readonly string[] = ["gastronomique", "bistronomique", "brasserie", "bistrot"];

/** « 24.00 » → « 24 » ; « 24.5 » → « 24.50 » (chinois) ou « 24,50 » (français). Chaîne seulement, aucun calcul. */
export function euros(v: string, lang: "zh" | "fr"): string {
  const [i, d = ""] = v.split(".");
  const c = d.padEnd(2, "0").slice(0, 2);
  return `${c === "00" ? i : `${i}${lang === "fr" ? "," : "."}${c}`} €`;
}

const ZH_DAY = ["一", "二", "三", "四", "五", "六", "日"];
const FR_DAY = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
/** Rang du jour de la semaine, 0 = lundi. */
export const weekdayOf = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
export const zhDate = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
/** Dates d'une fermeture telles qu'écrites dans le texte chinois : « 12月24日至12月26日 ». */
export const closureDates = (from: string, to: string) =>
  from === to ? zhDate(from) : `${zhDate(from)}至${zhDate(to)}`;
/** « 24 décembre », et « 1er janvier » pour le premier du mois. */
export const frDate = (day: string) =>
  new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", timeZone: "UTC" })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(/^1(?=\s)/, "1er");

/** Horaires (jour 1 = lundi) → phrases chinoise et française, jours identiques regroupés. null si aucun horaire. */
export function hoursSentences(h: readonly { day: number; opens: string; closes: string }[]) {
  if (!h.length) return { zh: null, fr: null };
  const line = (d: number) =>
    h
      .filter((x) => x.day === d)
      // « 23:59 » est la façon dont un logiciel écrit minuit : jamais montré tel quel aux clients (C04-221).
      .map((x) => `${x.opens}–${x.closes === "23:59" ? "24:00" : x.closes}`)
      .join("、");
  const groups: { from: number; to: number; t: string }[] = [];
  for (let d = 1; d <= 7; d++) {
    const t = line(d),
      last = groups.at(-1);
    if (last && last.t === t) last.to = d;
    else groups.push({ from: d, to: d, t });
  }
  const zhDays = (g: { from: number; to: number }) =>
    g.from === 1 && g.to === 7
      ? "每天"
      : g.from === g.to
        ? `周${ZH_DAY[g.from - 1]}`
        : `周${ZH_DAY[g.from - 1]}至周${ZH_DAY[g.to - 1]}`;
  const frDays = (g: { from: number; to: number }) =>
    g.from === 1 && g.to === 7
      ? "tous les jours"
      : g.from === g.to
        ? `le ${FR_DAY[g.from - 1]}`
        : `du ${FR_DAY[g.from - 1]} au ${FR_DAY[g.to - 1]}`;
  return {
    zh: groups.map((g) => `${zhDays(g)} ${g.t || "休息"}`).join("，"),
    fr: groups
      .map((g) => `${frDays(g)} ${g.t ? g.t.replaceAll("、", " et ").replace(/–(?:24|00):00/g, "–minuit") : "fermé"}`)
      .join(", "),
  };
}

/* ──────────────── Texte proposé ──────────────── */

export type Subject =
  | { kind: "plat"; name: string; zh: string | null; price: string | null }
  | {
      kind: "menu";
      name: string;
      price: string | null;
      courses: number;
      /** Menu proposé sur une période (Noël, Saint-Valentin…) : les dates sont écrites. */
      from?: string | null;
      to?: string | null;
    }
  | { kind: "soiree"; event: string; day: string; time: string }
  | { kind: "fermeture"; from: string; to: string }
  | { kind: "ambiance" };
export interface Proposal {
  title: string;
  body: string;
  fr: string;
  /** Nom du sujet en français, affiché dans les listes. */
  label: string;
  tags: { zh: string; fr: string }[];
  selected: string[];
}

export const len = (s: string) => [...s].length;
const cap = (s: string) => s.charAt(0).toLocaleUpperCase("fr") + s.slice(1);

/** Ligne d'un texte proposé qui commence par ce mot (« 价格 », « 地址 », « 营业时间 », « 供应日期 »), ou null. */
export const factLine = (body: string, word: string): string | null =>
  body.split("\n").find((l) => l.startsWith(`${word}：`)) ?? null;

/** `turn` : numéro d'ordre d'une publication préparée seule ; deux de suite ne disent jamais la même chose (C04-227). */
export function propose(s: Subject, f: XhsFacts, turn = 0): Proposal {
  const place = f.paris ? "巴黎" : "法国",
    placeFr = f.paris ? "à Paris" : "en France";
  const food = f.french ? "法餐" : "餐厅",
    foodFr = f.french ? "Cuisine française" : "Restaurant";
  const zh: string[] = [],
    fr: string[] = [];
  const fact = (a: string | null | false, b: string | null | false) => {
    if (a) zh.push(a);
    if (b) fr.push(b);
  };
  const practical = (price: string | null, hours = true) => {
    zh.push("");
    fr.push("");
    fact(price && `价格：${euros(price, "zh")}`, price && `Prix : ${euros(price, "fr")}`);
    if (hours) fact(f.hoursZh && `营业时间：${f.hoursZh}`, f.hoursFr && `Horaires : ${f.hoursFr}`);
    fact(f.address && `地址：${f.address}`, f.address && `Adresse : ${f.address}`);
  };
  const book = () => {
    zh.push("", "想来的朋友可以私信我们订位。");
    fr.push("", "Pour réserver, écrivez-nous en message privé.");
  };
  const fit = (...options: string[]) => options.find((t) => len(t) <= TITLE_MAX) ?? options.at(-1)!;
  let title = "",
    titleFr = "",
    label = "",
    own: { zh: string; fr: string }[] = [];

  if (s.kind === "plat") {
    label = s.name;
    const dish = s.zh ?? s.name;
    title = fit(`${place}${food}｜来一份${dish}`, `${place}${food}｜${dish}`, `${place}${food}｜今天吃什么`);
    titleFr = `${foodFr} ${placeFr} : ${title.includes(dish) ? s.name : "que manger aujourd'hui"}`;
    const [say, sayFr] = [
      [`来${place}想吃${dish}吗？`, `Envie de goûter : ${s.name} ?`],
      [`今天吃什么？可以试试${dish}。`, `Que manger aujourd'hui ? Vous pouvez essayer : ${s.name}.`],
      [`在${place}，来一份${dish}吧。`, `${cap(placeFr)}, prenez une part de : ${s.name}.`],
    ][turn % 3]!;
    zh.push(say!, "慢慢坐下来，享受一顿饭的时光。");
    fr.push(sayFr!, "Installez-vous et prenez le temps d'un bon repas.");
    practical(s.price);
    book();
    if (s.zh && !/[\s、，]/.test(s.zh)) own = [{ zh: `#${s.zh}`, fr: s.name }];
  } else if (s.kind === "menu") {
    label = s.name;
    const n = s.courses >= 2 && s.courses <= 7 ? ["", "", "两", "三", "四", "五", "六", "七"][s.courses]! : null;
    title = fit(`${place}${food}｜${n ? `${n}道式` : ""}套餐`);
    titleFr = `${foodFr} ${placeFr} : menu${n ? ` en ${s.courses} plats` : ""}`;
    zh.push(n ? `一顿饭吃到${n}道菜。` : "来试试我们的套餐。");
    fr.push(n ? `${s.courses} plats en un seul repas.` : "Venez essayer notre menu.");
    const { from, to } = s;
    if (from && to)
      fact(
        from === to ? `供应日期：${zhDate(from)}` : `供应日期：${zhDate(from)}至${zhDate(to)}`,
        from === to ? `Proposé le ${frDate(from)}` : `Proposé du ${frDate(from)} au ${frDate(to)}`,
      );
    else if (from) fact(`供应日期：${zhDate(from)}起`, `Proposé à partir du ${frDate(from)}`);
    else if (to) fact(`供应日期：${zhDate(to)}前（含当天）`, `Proposé jusqu'au ${frDate(to)} compris`);
    practical(s.price);
    book();
    own = [{ zh: "#套餐", fr: "menu" }];
  } else if (s.kind === "soiree") {
    const e = EVENTS.find((x) => x.code === s.event) ?? EVENTS[0];
    label = `${e.fr}, ${frDate(s.day)}`;
    title = fit(`${place}${zhDate(s.day)}｜${e.zh}`, `${place}｜${e.zh}`);
    titleFr = `${f.paris ? "Paris" : "France"}, ${frDate(s.day)} : ${e.fr}`;
    zh.push(`${zhDate(s.day)}周${ZH_DAY[weekdayOf(s.day)]}晚上，${e.what}，再吃一顿好饭。`, "", `开始时间：${s.time}`);
    fr.push(
      `${cap(FR_DAY[weekdayOf(s.day)]!)} ${frDate(s.day)} au soir : ${e.fr}, avec un bon dîner.`,
      "",
      `Début : ${s.time.replace(":", " h ")}`,
    );
    fact(f.address && `地址：${f.address}`, f.address && `Adresse : ${f.address}`);
    zh.push("", "座位有限，可以私信我们订位。");
    fr.push("", "Places limitées, réservez en message privé.");
    own = [{ zh: e.tag, fr: e.fr }];
  } else if (s.kind === "fermeture") {
    const one = s.from === s.to;
    const days = closureDates(s.from, s.to);
    const daysFr = one ? `le ${frDate(s.from)}` : `du ${frDate(s.from)} au ${frDate(s.to)}`;
    label = `fermeture ${one ? "du" : ""} ${one ? frDate(s.from) : daysFr}`.replace(/\s+/g, " ");
    title = fit(`通知｜${days}${one ? "休息一天" : "休息"}`, `通知｜${zhDate(s.from)}起休息`);
    titleFr = `Information : fermé ${daysFr}`;
    zh.push(`${days}我们休息，其他时间照常营业。`);
    fr.push(`Nous sommes fermés ${daysFr}. Le reste du temps, nos horaires ne changent pas.`);
    const inside = (md: string) => {
      for (let d = s.from, i = 0; d <= s.to && i < 60; d = addDaysIso(d, 1), i++) if (d.slice(5) === md) return true;
      return false;
    };
    if (inside("12-25")) {
      zh.push("", "祝大家圣诞快乐！");
      fr.push("", "Joyeux Noël à tous !");
    } else if (inside("01-01")) {
      zh.push("", "祝大家新年快乐！");
      fr.push("", "Bonne année à tous !");
    }
    own = [{ zh: "#营业时间", fr: "horaires d'ouverture" }];
  } else {
    label = "le restaurant";
    const v = [
      {
        t: ["来坐坐吧", "venez vous asseoir"],
        a: [`在${place}找地方吃饭吗？`, `Vous cherchez où manger ${placeFr} ?`],
        b: ["慢慢坐下来，享受一顿饭的时光。", "Installez-vous et prenez le temps d'un bon repas."],
      },
      {
        t: ["休息一下，吃顿饭", "faites une pause, prenez un repas"],
        a: ["逛累了吗？来我们这里坐一坐。", "Assez marché ? Venez vous asseoir chez nous."],
        b: ["点几道菜，慢慢吃，慢慢聊。", "Choisissez quelques plats, mangez et parlez tranquillement."],
      },
      {
        t: ["和朋友一起吃饭", "un repas entre amis"],
        a: [`和家人、朋友一起来${place}吗？`, `Vous venez ${placeFr} en famille ou entre amis ?`],
        b: ["找一张桌子，好好吃一顿饭。", "Prenez une table et faites un bon repas."],
      },
    ][turn % 3]!;
    title = `${place}${food}｜${v.t[0]}`;
    titleFr = `${foodFr} ${placeFr} : ${v.t[1]}`;
    zh.push(v.a[0]!, v.b[0]!);
    fr.push(v.a[1]!, v.b[1]!);
    practical(null);
    book();
  }

  const common: { zh: string; fr: string }[] = [
    ...(f.paris
      ? [
          { zh: "#巴黎美食", fr: "manger à Paris" },
          { zh: "#巴黎餐厅", fr: "restaurant à Paris" },
        ]
      : [{ zh: "#法国餐厅", fr: "restaurant en France" }]),
    ...(f.french ? [{ zh: "#法餐", fr: "cuisine française" }] : []),
    ...(f.paris
      ? [
          { zh: "#巴黎旅游", fr: "voyage à Paris" },
          { zh: "#巴黎生活", fr: "vie à Paris" },
          { zh: "#巴黎攻略", fr: "bons plans Paris" },
        ]
      : [{ zh: "#法国旅游", fr: "voyage en France" }]),
    { zh: "#法国美食", fr: "gastronomie française" },
  ];
  const tags = [...own, ...common].filter((t, i, a) => a.findIndex((x) => x.zh === t.zh) === i);
  return {
    title,
    body: tidy(zh),
    fr: `${titleFr}\n\n${tidy(fr)}`,
    label: cap(label),
    tags,
    selected: tags.slice(0, 4).map((t) => t.zh),
  };
}
const tidy = (lines: string[]) =>
  lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Texte à coller dans Xiaohongshu : corps puis hashtags. */
export const fullText = (body: string, tags: readonly string[]) =>
  tags.length ? `${body}\n\n${tags.join(" ")}` : body;

/* ──────────────── Contrôle avant publication ──────────────── */

export interface Check {
  code: "photos" | "titre" | "texte" | "hashtags" | "contact" | "mots" | "date" | "ouverture";
  state: "bon" | "voir" | "corriger";
  label: string;
}
const OUTSIDE =
  /微信|wechat|https?:|www\.|\.(?:com|fr|cn|net)\b|\+?\d(?:[\s.-]?\d){8,}|淘宝|抖音|扫码|二维码|加\s?v\b|whatsapp|instagram|facebook|tiktok|\S+@\S+/i;
/** « Parfait », « pour toujours », « prix cassés » ajoutés au tour 85 (guide Sohu de juillet 2026, non officiel : simple conseil). */
const ABSOLUTE = /最(?!近)|第一(?!次)|顶级|唯一|完美|永久|永不|终身|秒杀|100\s?%|国家级|全网/;

export function checkPost(p: {
  kind: string;
  title: string;
  body: string;
  tags: readonly string[];
  photos: number;
  at: Date | null;
  now: Date;
  closedDays: readonly string[];
  /** Dernier jour où l'annonce a un sens : jour de la soirée, dernier jour de fermeture ou du menu. */
  lastDay?: string | null;
  /** Jour de la soirée annoncée : le restaurant doit être ouvert. */
  eventDay?: string | null;
}): Check[] {
  const c = (code: Check["code"], bad: boolean, ko: string, ok: string, soft = false): Check => ({
    code,
    state: bad ? (soft ? "voir" : "corriger") : "bon",
    label: bad ? ko : ok,
  });
  // Au-delà des limites, le texte est refusé de toute façon : le relire en entier occupait le serveur (C13-215).
  const text = `${p.title.slice(0, 5 * TITLE_MAX)}\n${p.body.slice(0, 5 * BODY_MAX)}`;
  const out = OUTSIDE.exec(text)?.[0] ?? null,
    abs = ABSOLUTE.exec(text)?.[0] ?? null;
  const total = len(fullText(p.body, p.tags));
  const past = !!p.at && p.at.getTime() < p.now.getTime() - 60_000;
  const closed = !!p.at && p.kind !== "fermeture" && p.closedDays.includes(parisDay(p.at));
  const eventClosed = !!p.eventDay && p.closedDays.includes(p.eventDay);
  const late = !!p.at && !past && !!p.lastDay && parisDay(p.at) > p.lastDay;
  return [
    c(
      "photos",
      p.photos < 1 || p.photos > PHOTOS_MAX,
      p.photos ? `${PHOTOS_MAX} photos au plus` : "Choisissez au moins une photo",
      `De 1 à ${PHOTOS_MAX} photos`,
    ),
    c(
      "titre",
      !p.title.trim() || len(p.title.trim()) > TITLE_MAX,
      p.title.trim() ? `Titre trop long (${TITLE_MAX} caractères au plus)` : "Le titre est vide",
      `Titre de ${TITLE_MAX} caractères au plus`,
    ),
    c(
      "texte",
      !p.body.trim() || total > BODY_MAX,
      p.body.trim() ? "Texte trop long (1 000 caractères au plus, hashtags compris)" : "Le texte est vide",
      "Texte de 1 000 caractères au plus",
    ),
    c("hashtags", p.tags.length > TAGS_MAX, `${TAGS_MAX} hashtags au plus`, `${TAGS_MAX} hashtags au plus`),
    c("contact", !!out, `Retirez « ${out} » : contact, lien ou autre réseau`, "Aucun contact ni lien extérieur"),
    c(
      "mots",
      !!abs,
      `Mot excessif : « ${abs} » peut freiner la publication`,
      "Aucun mot excessif (« meilleur », « numéro 1 »)",
      true,
    ),
    c(
      "date",
      !p.at || past || late,
      late
        ? `Trop tard : ${p.kind === "fermeture" ? "la fermeture sera finie" : p.kind === "menu" ? "ce menu ne sera plus proposé" : "la soirée sera passée"} (${frDate(p.lastDay!)})`
        : p.at
          ? "Cette heure est déjà passée"
          : "Choisissez un jour et une heure",
      "Date à venir",
    ),
    c(
      "ouverture",
      closed || eventClosed,
      eventClosed
        ? `Le restaurant est noté fermé le jour de la soirée (${frDate(p.eventDay!)})`
        : "Le restaurant est fermé ce jour-là",
      p.kind === "fermeture" ? "Fermeture annoncée" : "Aucune fermeture connue ce jour-là",
      true,
    ),
  ];
}
export const firstBlocking = (checks: readonly Check[]) => checks.find((c) => c.state === "corriger") ?? null;

/** Hashtags propres : « #mot », sans espace ni doublon. */
export function cleanTags(raw: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of raw) {
    const w = r.trim().replace(/^[#＃]+/, "");
    if (!w || len(w) > 30 || !/^[\p{L}\p{N}_·]+$/u.test(w)) continue;
    if (!out.includes(`#${w}`)) out.push(`#${w}`);
  }
  return out;
}

/* ──────────────── Réponses aux commentaires ──────────────── */

type Topic =
  "sante" | "allergie" | "plainte" | "resa" | "paiement" | "carte" | "prix" | "horaires" | "adresse" | "merci";
/** Du plus grave au plus simple : un mot de santé ou d'allergie passe avant tout le reste. */
const TOPICS: readonly [Topic, RegExp][] = [
  [
    "sante",
    /拉肚子|食物中毒|吃坏|吃壞|吐了|生病|腹泻|腹瀉|intoxi|\bmalades?\b|\bvomi|food poison|\b(?:got|felt|was) sick\b/i,
  ],
  ["allergie", /过敏|過敏|花生|坚果|堅果|乳糖|麸质|麩質|无麸|allerg|gluten|arachide|cacahu|peanut/i],
  [
    "plainte",
    /难吃|難吃|避雷|(?:^|[^不没沒会會])踩雷|(?:^|[^值])不值|宰客|差评|差評|恶心|噁心|(?:骗|騙)|不会再|不會再|不卫生|不衛生|头发|頭髮|蟑螂|虫子|蟲子|太(?:贵|貴|咸|鹹|久|腻|膩|硬)|有点(?:贵|咸|腻|硬)|有點(?:貴|鹹|膩|硬)|服务差|服務差|\btrop (?:chère?s?|salée?s?|cuite?s?|longs?|longue)(?![\p{L}])|\bplus jamais\b|\bcafards?\b|\bcheveux?\b|不(?:太|怎么|怎麼|是很)?(?:好吃|喜欢|喜歡|推荐|推薦|新鲜|新鮮)|(?:没|沒)(?:有|那么|那麼|想象中)[^，。！？]{0,6}好吃|失望|被宰|苍蝇|蒼蠅|一般般|贵死|貴死|(?:等了|排队|排隊|排了)[^，。！？]{0,6}(?:小时|小時|分钟|分鐘)|太差|很差|太慢|态度|態度|冷的|被坑|déçue?s?|decue?s?\b|mauvais|\bfroide?s?\b|\blente?s?\b|\bsales?\b|arnaque|horrible|dégo[uû]t|immangeable|\bpas (?:du tout |très |vraiment |trop |si )?(?:bon(?:ne)?s?|super|excellente?s?|délicieu\w*|aimé|apprécié|frais|fraîche)(?![\p{L}])|disappoint|terrible|awful|disgusting|\bnot (?:very |that |so |really )?(?:good|great|tasty|fresh)\b|\b(?:didn|don)['’]t like\b|\bwas (?:cold|slow|rude|bad)\b/iu,
  ],
  ["resa", /预约|預約|预订|預訂|订位|訂位|订座|留位|预定|預定|(?:提前|需要|要)[订訂]|有位|réserv|reserv|\bbook/i],
  [
    "paiement",
    /支付宝|支付寶|微信支付|刷卡|现金|現金|付款|信用卡|alipay|wechat pay|carte (?:bancaire|bleue)|\bpayer\b|\bpaiement/i,
  ],
  // La réponse parle de la carte en chinois : « Combien coûte le menu ? » la recevait aussi (C04-478).
  [
    "carte",
    /菜单|菜單|\b(?:carte|menus?)\b[^.!?]{0,20}\bchinois|\bchinese\b[^.!?]{0,20}\bmenus?\b|\bmenus?\b[^.!?]{0,20}\bchinese\b/i,
  ],
  [
    "prix",
    /多少钱|多少錢|价格|價格|价钱|人均|贵吗|貴嗎|贵不贵|貴不貴|\bprix\b|combien|\bprice|how much|c['’]est cher/i,
  ],
  ["horaires", /几点|幾點|营业|營業|开门|開門|关门|關門|开吗|開嗎|horaire|\bouvert|\bheures?\b|\bopen\b/i],
  [
    "adresse",
    /在哪|哪里|哪裡|几区|幾區|哪个区|哪個區|地址|怎么走|怎麼走|地铁|地鐵|adresse|métro|(?:^|[^\p{L}])où(?:[^\p{L}]|$)|\bwhere\b/iu,
  ],
  [
    "merci",
    /好吃|喜欢|喜歡|不错|不錯|赞|讚|想去|(?:^|[^不])想吃|打卡|收藏|种草|種草|馋|饞|délicieu|excellent|\bbravo\b|\bsuper\b|\bmerci\b|\bthanks?\b/i,
  ],
];
const HEAD: Record<Topic | "autre", string> = {
  sante: "Santé d'un client : appelez la direction avant de répondre",
  allergie: "Allergie : ne promettez rien, vérifiez en cuisine",
  plainte: "Client mécontent : relisez avant d'envoyer",
  resa: "Question sur une réservation",
  paiement: "Question sur le paiement",
  carte: "Question sur la carte",
  prix: "Question sur les prix",
  horaires: "Question sur les horaires",
  adresse: "Question sur l'adresse",
  merci: "Compliment",
  autre: "Question non reconnue : vérifiez que cette réponse convient",
};
export interface Answer {
  head: string;
  /** Réponse à copier. */
  text: string;
  /** Ce qu'elle dit en français (null si elle est déjà en français). */
  french: string | null;
  careful: boolean;
}

export function answerComment(comment: string, f: XhsFacts, today: string): Answer | null {
  const t = comment.trim();
  if (!t) return null;
  const chinese = /\p{Script=Han}/u.test(t);
  const question = /[吗嗎？?]/.test(t);
  // « 不错，但是… », « bon mais… » : un compliment avec une réserve ne reçoit pas un simple merci.
  const reserve = /但|可是|不过|不過|就是|\bmais\b|\bbut\b/i.test(t);
  let found: (Topic | "autre")[] = TOPICS.filter(
    ([k, re]) => re.test(t) && !(k === "merci" && (question || reserve)),
  ).map(([k]) => k);
  const serious = (["sante", "allergie", "plainte"] as const).find((k) => found.includes(k));
  if (serious) found = [serious];
  else {
    const q = found.filter((k) => k !== "merci");
    found = q.length ? q.slice(0, 2) : found.length ? ["merci"] : ["autre"];
  }
  // Trois jours au plus étaient cités : pendant deux semaines de vacances, le client lisait « ouvert » dès le quatrième (C04-477).
  const next = dayRanges(
    f.closedDays.filter((d) => d >= today),
    366,
  ).filter((r) => r.from <= addDaysIso(today, 14));
  const say = (k: Topic | "autre"): [string, string] => {
    switch (k) {
      case "sante":
        return [
          "看到您的留言，我们非常重视。请私信告诉我们用餐日期和联系方式，负责人会尽快联系您。",
          "Nous prenons votre message très au sérieux. Écrivez-nous en privé la date du repas et comment vous joindre, un responsable vous contacte au plus vite.",
        ];
      case "allergie":
        return [
          "过敏问题请一定提前私信我们，到店时也请告诉服务员，我们会跟厨房确认。",
          "Pour une allergie, écrivez-nous toujours avant de venir et prévenez aussi le serveur : nous vérifions avec la cuisine.",
        ];
      case "plainte":
        return [
          "很抱歉这次没有让您满意。可以私信告诉我们用餐日期和情况吗？我们会认真处理。",
          "Nous sommes désolés que vous n'ayez pas été satisfait. Pouvez-vous nous écrire en privé la date et ce qui s'est passé ? Nous allons nous en occuper.",
        ];
      case "resa":
        return [
          "谢谢关注！可以私信告诉我们日期、时间和人数，我们帮您看位子。",
          "Merci ! Écrivez-nous en privé la date, l'heure et le nombre de personnes, nous regardons les places.",
        ];
      case "paiement":
        return f.alipay
          ? ["可以用支付宝和微信支付，也可以刷卡。", "Vous pouvez payer avec Alipay, WeChat Pay ou par carte."]
          : [
              "目前可以刷卡，暂时不支持支付宝和微信支付。",
              "Vous pouvez payer par carte, pas encore avec Alipay ni WeChat Pay.",
            ];
      case "carte":
        return f.menuZh
          ? [
              "我们有中文菜单，到店跟服务员说一声就可以。",
              "Nous avons une carte en chinois, demandez-la au serveur en arrivant.",
            ]
          : [
              "目前还没有中文菜单，不过我们很乐意为您介绍每道菜。",
              "Nous n'avons pas encore de carte en chinois, mais nous vous présentons chaque plat avec plaisir.",
            ];
      case "prix":
        if (!f.mains)
          return [
            "价格可以私信我们，我们马上回复您。",
            "Écrivez-nous en privé pour les prix, nous vous répondons vite.",
          ];
        return f.mains.min === f.mains.max
          ? [`主菜 ${euros(f.mains.min, "zh")}。`, `Nos plats sont à ${euros(f.mains.min, "fr")}.`]
          : [
              `主菜 ${euros(f.mains.min, "zh")} 到 ${euros(f.mains.max, "zh")}。`,
              `Nos plats vont de ${euros(f.mains.min, "fr")} à ${euros(f.mains.max, "fr")}.`,
            ];
      case "horaires":
        if (!f.hoursZh || !f.hoursFr)
          return ["营业时间可以私信我们确认。", "Écrivez-nous en privé, nous vous confirmons nos horaires."];
        return [
          `我们的营业时间：${f.hoursZh}${next.length ? `；${next.map((r) => closureDates(r.from, r.to)).join("、")}休息` : ""}。`,
          `Nos horaires : ${f.hoursFr}${next.length ? ` ; fermé ${next.map((r) => (r.from === r.to ? `le ${frDate(r.from)}` : `du ${frDate(r.from)} au ${frDate(r.to)}`)).join(", ")}` : ""}.`,
        ];
      case "adresse":
        return f.address
          ? [
              `我们的地址：${f.address}。需要路线可以私信我们。`,
              `Notre adresse : ${f.address}. Pour l'itinéraire, écrivez-nous en privé.`,
            ]
          : ["可以私信我们，我们把路线发给您。", "Écrivez-nous en privé, nous vous envoyons l'itinéraire."];
      case "merci":
        return ["谢谢您的喜欢！期待您来店里。", "Merci beaucoup ! Au plaisir de vous accueillir."];
      default:
        return [
          "谢谢留言！可以私信我们，我们会尽快回复。",
          "Merci pour votre message ! Écrivez-nous en privé, nous répondrons au plus vite.",
        ];
    }
  };
  const parts = found.map(say);
  const zh = parts.map((p) => p[0]).join(""),
    fr = parts.map((p) => p[1]).join(" ");
  return {
    head: found.length > 1 ? "Deux questions reconnues" : HEAD[found[0]!],
    text: chinese ? zh : fr,
    french: chinese ? fr : null,
    careful: !!serious || found[0] === "autre",
  };
}

/* ──────────────── Compte et rappels ──────────────── */

/**
 * Lien de profil ou numéro Xiaohongshu → identifiant gardé ; null si ce n'est pas un profil. « Partager » dans l'application
 * copie une phrase avec le lien dedans : le lien y est repris.
 */
export function parseProfile(raw: string): string | null {
  const text = raw.trim();
  const v = /[^\x21-\x7e]/.test(text) ? (/https?:\/\/[\x21-\x7e]+/i.exec(text)?.[0] ?? text) : text;
  const m =
    /^(?:https?:\/\/)?(?:www\.)?(xiaohongshu\.com\/user\/profile\/[\w-]{4,64}|xhslink\.com\/[\w/-]{4,64})\/?(?:[?#].*)?$/i.exec(
      v,
    );
  if (m) {
    // Le domaine n'a pas de casse ; l'identifiant, si.
    const [host, ...rest] = m[1]!.split("/");
    return [host!.toLowerCase(), ...rest].join("/").replace(/\/$/, "");
  }
  return /^[A-Za-z0-9_]{6,20}$/.test(v) ? v : null;
}
export const profileUrl = (key: string) =>
  key.includes("/") ? `https://www.${key}`.replace("www.xhslink", "xhslink") : null;

/** Rappels « lire les commentaires » : 2 heures, 1 jour et 3 jours après la publication. */
export const COMMENT_STEPS_H = [2, 24, 72] as const;
/** Un rappel ne sonne jamais la nuit : entre 22 h et 9 h (heure de Paris), il attend 9 h. */
export function notAtNight(at: Date): Date {
  const h = parisTime(at),
    d = parisDay(at);
  if (h >= "22:00") return parisInstant(addDaysIso(d, 1), "09:00");
  return h < "09:00" ? parisInstant(d, "09:00") : at;
}
export function commentReminder(publishedAt: Date, step: number): Date | null {
  const h = COMMENT_STEPS_H[step];
  return h === undefined ? null : notAtNight(new Date(publishedAt.getTime() + h * 3_600_000));
}

/** Heure de départ des publications préparées depuis les photos. */
export const AUTO_TIME = "18:30";

/* ──────────────── Statistiques recopiées ──────────────── */

export const METRICS = [
  { code: "views", label: "Vues" },
  { code: "likes", label: "J'aime" },
  { code: "saves", label: "Enregistrées" },
  { code: "comments", label: "Commentaires" },
] as const;
export type Metric = (typeof METRICS)[number]["code"];
/** Unités de Xiaohongshu : au-delà de 10 000, l'application n'affiche que « 1.2万 » (12 000) ; « 1.2w » s'écrit aussi. */
const COUNT_UNITS: Record<string, number> = { 万: 4, 萬: 4, w: 4, 千: 3, k: 3 };
/** « 1 240 », « 1,240 » → 1240 ; « 1.2万 » → 12000 ; vide → null (donnée manquante) ; autre chose → undefined (refusé). */
export function parseCount(raw: string): number | null | undefined {
  const v = raw.replace(/[\s\u00a0\u202f]/g, "").toLowerCase();
  if (!v) return null;
  const u = /^(\d{1,5})(?:[.,](\d{1,3}))?([万萬w千k])$/.exec(v);
  // Virgule déplacée dans le texte, sans calcul à virgule. Plus de chiffres que l'unité n'en porte : refusé.
  if (u) return Number(u[1]! + (u[2] ?? "").padEnd(COUNT_UNITS[u[3]!]!, "0"));
  if (/^\d{1,3}(?:[.,]\d{3}){1,2}$/.test(v)) return Number(v.replace(/[.,]/g, ""));
  return /^\d{1,9}$/.test(v) ? Number(v) : undefined;
}
