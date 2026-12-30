import { describe, expect, it } from "vitest";
import { dishInChinese } from "@/lib/xiaohongshu/dishes";
import {
  AUTO_TIME,
  BODY_MAX,
  EVENTS,
  TITLE_MAX,
  answerComment,
  checkPost,
  cleanTags,
  commentReminder,
  euros,
  firstBlocking,
  fullText,
  hoursSentences,
  len,
  notAtNight,
  parseCount,
  parseProfile,
  profileUrl,
  propose,
  type Subject,
  type XhsFacts,
} from "@/lib/xiaohongshu/rules";
import { parisDay, parisInstant, parisTime } from "@/lib/social/rules";

const FULL: XhsFacts = {
  paris: true,
  french: true,
  address: "12 rue de l'Exemple, 75011 Paris",
  hoursZh: "每天 12:00–23:00",
  hoursFr: "tous les jours 12:00–23:00",
  mains: { min: "16.00", max: "31.50" },
  menuZh: false,
  alipay: false,
  closedDays: ["2026-12-25"],
};
const EMPTY: XhsFacts = {
  ...FULL,
  paris: false,
  french: false,
  address: null,
  hoursZh: null,
  hoursFr: null,
  mains: null,
  closedDays: [],
};
const NOW = new Date("2026-12-22T10:00:00Z");
const SUBJECTS: Subject[] = [
  { kind: "plat", name: "Tartare de bœuf", zh: "鞑靼牛肉", price: "19.50" },
  { kind: "plat", name: "Pavé de cabillaud rôti aux petits légumes de saison", zh: null, price: null },
  { kind: "menu", name: "Menu du midi", price: "24.00", courses: 3 },
  { kind: "menu", name: "Formule", price: null, courses: 0 },
  ...EVENTS.map((e): Subject => ({ kind: "soiree", event: e.code, day: "2026-12-29", time: "20:00" })),
  { kind: "fermeture", from: "2026-12-25", to: "2026-12-25" },
  { kind: "fermeture", from: "2026-12-28", to: "2027-01-03" },
  { kind: "ambiance" },
];

describe("texte chinois proposé", () => {
  it("chaque sujet passe le contrôle de Xiaohongshu, avec ou sans faits connus", () => {
    for (const f of [FULL, EMPTY])
      for (const s of SUBJECTS) {
        const p = propose(s, f);
        expect(len(p.title), p.title).toBeLessThanOrEqual(TITLE_MAX);
        expect(len(fullText(p.body, p.selected))).toBeLessThanOrEqual(BODY_MAX);
        expect(cleanTags(p.selected)).toEqual(p.selected);
        const checks = checkPost({
          kind: s.kind,
          title: p.title,
          body: p.body,
          tags: p.selected,
          photos: 1,
          at: parisInstant("2026-12-23", AUTO_TIME),
          now: NOW,
          closedDays: f.closedDays,
        });
        expect(
          checks.filter((c) => c.state !== "bon"),
          `${s.kind} ${p.title}`,
        ).toEqual([]);
        expect(p.fr.length).toBeGreaterThan(20);
        expect(`${p.title}${p.body}${p.fr}${p.label}`).not.toMatch(/undefined|null|NaN/);
      }
  });
  it("écrit les faits d'ALTAIR et n'invente pas ceux qui manquent", () => {
    const p = propose(SUBJECTS[0]!, FULL);
    expect(p.body).toContain("价格：19.50 €");
    expect(p.fr).toContain("Prix : 19,50 €");
    expect(p.body).toContain(FULL.address);
    const q = propose({ ...SUBJECTS[0]!, price: null } as Subject, EMPTY);
    expect(q.body).not.toMatch(/价格|营业时间|地址/);
    expect(q.title).not.toContain("巴黎");
    expect(q.title).not.toContain("法餐");
  });
  it("plat inconnu : le dictionnaire répond null, un nom écrit par le restaurant est repris", () => {
    expect(dishInChinese("Plat jamais vu du chef", {})).toBeNull();
    expect(dishInChinese("Tartare de bœuf", {})).toMatch(/\p{Script=Han}/u);
  });
});

describe("contrôle avant publication", () => {
  const ok = {
    kind: "ambiance",
    title: "巴黎法餐",
    body: "来坐坐吧",
    tags: ["#巴黎美食"],
    photos: 1,
    at: new Date("2026-12-23T17:30:00Z"),
    now: NOW,
    closedDays: [] as string[],
  };
  const bad = (o: Partial<typeof ok>) => firstBlocking(checkPost({ ...ok, ...o }))?.code ?? null;
  it("bloque ce que Xiaohongshu refuse", () => {
    expect(bad({})).toBeNull();
    expect(bad({ photos: 0 })).toBe("photos");
    expect(bad({ photos: 19 })).toBe("photos");
    expect(bad({ title: "一".repeat(21) })).toBe("titre");
    expect(bad({ body: "一".repeat(1000) })).toBe("texte");
    expect(bad({ at: new Date("2026-12-22T09:00:00Z") })).toBe("date");
    for (const t of ["加微信 abc", "https://altair.paris", "01 23 45 67 89", "contact@exemple.fr", "扫码订位"])
      expect(bad({ body: t }), t).toBe("contact");
  });
  it("C13-215 : un texte démesuré est refusé tout de suite", () => {
    const debut = performance.now();
    expect(bad({ body: ";·".repeat(200_000) })).toBe("texte");
    expect(bad({ title: "a".repeat(400_000) })).toBe("titre");
    expect(performance.now() - debut).toBeLessThan(2000);
  });
  it("signale sans bloquer un mot excessif et un jour fermé", () => {
    // Promesses que Xiaohongshu freine aussi (tour 85) : un conseil, jamais un blocage.
    for (const body of ["完美的一餐", "永久优惠", "秒杀价"]) {
      expect(checkPost({ ...ok, body }).find((x) => x.code === "mots")?.state, body).toBe("voir");
      expect(bad({ body }), body).toBeNull();
    }
    const c = checkPost({ ...ok, body: "巴黎最好吃", closedDays: ["2026-12-23"] });
    expect(firstBlocking(c)).toBeNull();
    expect(c.filter((x) => x.state === "voir").map((x) => x.code)).toEqual(["mots", "ouverture"]);
  });
  it("hashtags nettoyés, sans doublon", () => {
    expect(cleanTags(["巴黎", "#巴黎", " #法餐 ", "#deux mots", "#", "#<b>"])).toEqual(["#巴黎", "#法餐"]);
  });
});

describe("réponses aux commentaires", () => {
  const head = (c: string, f = FULL) => answerComment(c, f, "2026-12-22");
  it("reconnaît les questions, en chinois et en français", () => {
    expect(head("人均多少钱？")!.text).toBe("主菜 16 € 到 31.50 €。");
    expect(head("人均多少钱？")!.french).toBe("Nos plats vont de 16 € à 31,50 €.");
    expect(head("你们几点营业？")!.text).toContain("12月25日休息");
    expect(head("C'est combien ?")).toMatchObject({ french: null, text: "Nos plats vont de 16 € à 31,50 €." });
    expect(head("可以用支付宝吗？")!.text).toContain("暂时不支持");
    expect(head("可以用支付宝吗？", { ...FULL, alipay: true })!.text).toContain("可以用支付宝");
    expect(head("在哪？几点开门？")!.head).toBe("Deux questions reconnues");
    expect(head("好吃！")!.head).toBe("Compliment");
    expect(head("   ")).toBeNull();
  });
  it("santé, allergie et plainte passent avant tout et appellent à la prudence", () => {
    expect(head("好吃，但是吃了拉肚子，多少钱？")).toMatchObject({
      careful: true,
      head: expect.stringContaining("Santé"),
    });
    expect(head("我对花生过敏，有菜单吗？")).toMatchObject({
      careful: true,
      head: expect.stringContaining("Allergie"),
    });
    expect(head("太失望了")!.careful).toBe(true);
    expect(head("今天天气")).toMatchObject({ careful: true, head: expect.stringContaining("non reconnue") });
  });
  it("vacances : toute la période, pas seulement trois jours (C04-477)", () => {
    const f = {
      ...FULL,
      closedDays: Array.from({ length: 14 }, (_, i) => `2027-01-${String(i + 1).padStart(2, "0")}`).concat(
        "2027-02-20",
      ),
    };
    const a = head("你们几点营业？", f)!;
    expect(a.text).toContain("1月1日至1月14日休息");
    expect(a.french).toContain("fermé du 1er janvier au 14 janvier.");
  });
  it("plaintes, prix et compliments courants ; la carte en chinois seulement quand on la demande (C04-478)", () => {
    for (const c of ["被宰了", "有苍蝇", "味道一般般", "等了一个小时", "排队两小时", "贵死了"])
      expect(head(c)!.head, c).toContain("mécontent");
    for (const c of ["Combien coûte le menu ?", "贵不贵", "C'est cher ?", "How much is the menu?"])
      expect(head(c)!.head, c).toBe("Question sur les prix");
    for (const c of ["Vous avez un menu enfant ?", "Le menu change souvent ?", "不想吃"])
      expect(head(c)!.head, c).toContain("non reconnue");
    for (const c of ["有中文菜单吗", "Avez-vous une carte en chinois ?", "Do you have a Chinese menu?"])
      expect(head(c)!.head, c).toBe("Question sur la carte");
    for (const c of ["好想吃", "收藏了", "下次去打卡"]) expect(head(c)!.head, c).toBe("Compliment");
  });
  it("un fait absent n'est jamais inventé", () => {
    for (const c of ["多少钱？", "几点开门？", "地址在哪？"]) expect(head(c, EMPTY)!.text).toContain("私信");
  });
});

describe("compte, horaires, rappels, chiffres", () => {
  it("lien de profil", () => {
    expect(parseProfile("https://www.XIAOHONGSHU.com/user/profile/5f1Ab9?x=1")).toBe(
      "xiaohongshu.com/user/profile/5f1Ab9",
    );
    expect(profileUrl("xiaohongshu.com/user/profile/5f1Ab9")).toBe("https://www.xiaohongshu.com/user/profile/5f1Ab9");
    expect(profileUrl(parseProfile("http://xhslink.com/m/AbCdEf")!)).toBe("https://xhslink.com/m/AbCdEf");
    expect(parseProfile("123456789")).toBe("123456789");
    expect(profileUrl("123456789")).toBeNull();
    for (const v of [
      "",
      "javascript:alert(1)",
      "https://evil.com/user/profile/abcd",
      "https://xiaohongshu.com.evil.com/user/profile/abcd",
      "https://www.xiaohongshu.com/explore",
    ])
      expect(parseProfile(v), v).toBeNull();
  });
  it("horaires regroupés", () => {
    const week = [1, 2, 3, 4, 5].map((day) => ({ day, opens: "12:00", closes: "14:30" }));
    expect(hoursSentences(week)).toEqual({
      zh: "周一至周五 12:00–14:30，周六至周日 休息",
      fr: "du lundi au vendredi 12:00–14:30, du samedi au dimanche fermé",
    });
    expect(hoursSentences([])).toEqual({ zh: null, fr: null });
    // Fermeture à minuit, écrite 23:59 par un logiciel (C04-221).
    const minuit = hoursSentences([1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, opens: "19:00", closes: "23:59" })));
    expect(minuit).toEqual({ zh: "每天 19:00–24:00", fr: "tous les jours 19:00–minuit" });
  });
  it("un rappel ne sonne jamais la nuit", () => {
    const show = (d: Date) => `${parisDay(d)} ${parisTime(d)}`;
    expect(show(notAtNight(new Date("2026-12-22T21:30:00Z")))).toBe("2026-12-23 09:00");
    expect(show(notAtNight(new Date("2026-12-22T03:00:00Z")))).toBe("2026-12-22 09:00");
    expect(show(commentReminder(new Date("2026-12-22T10:00:00Z"), 0)!)).toBe("2026-12-22 13:00");
    expect(commentReminder(NOW, 3)).toBeNull();
  });
  it("nombres recopiés et prix sans calcul flottant", () => {
    expect([parseCount("1 240"), parseCount(""), parseCount("1,2"), parseCount("-3")]).toEqual([
      1240,
      null,
      undefined,
      undefined,
    ]);
    // Tels que l'application les affiche (tour 106).
    for (const [t, n] of [
      ["1.2万", 12_000],
      ["12万", 120_000],
      ["1.25W", 12_500],
      ["3,5k", 3500],
      ["2千", 2000],
      ["1,240", 1240],
      ["1.240.000", 1_240_000],
    ] as const)
      expect(parseCount(t), t).toBe(n);
    for (const t of ["万", "1.2.3万", "1.2", "12a", "1万2", "1000+", "123456万"])
      expect(parseCount(t), t).toBeUndefined();
    expect([euros("24.00", "zh"), euros("24.5", "fr")]).toEqual(["24 €", "24,50 €"]);
  });
});
