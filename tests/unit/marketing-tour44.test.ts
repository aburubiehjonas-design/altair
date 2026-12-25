import { describe, expect, it } from "vitest";
import { answerComment, type XhsFacts } from "@/lib/xiaohongshu/rules";

const FACTS: XhsFacts = {
  paris: true,
  french: true,
  address: "1 rue Exemple, 75001 Paris",
  hoursZh: "每天 12:00–22:00",
  hoursFr: "tous les jours 12:00–22:00",
  mains: { min: "16.00", max: "30.00" },
  menuZh: true,
  alipay: false,
  closedDays: [],
};
const head = (c: string) => answerComment(c, FACTS, "2026-12-25")!.head;

describe("Réponses aux commentaires Xiaohongshu (appli MARKETING, tour 44)", () => {
  it.each([
    "避雷！",
    "踩雷",
    "完全不值",
    "第一次就踩雷了",
    "太贵了",
    "味道不错就是等太久",
    "汤里有头发",
    "宰客",
    "不会再来了",
    "C'était trop salé",
  ])("« %s » : client mécontent, jamais un simple merci", (c) => expect(head(c)).toContain("Client mécontent"));
  it.each(["不错，但是没什么特别", "Super déco mais bof"])("« %s » : compliment avec une réserve, à vérifier", (c) =>
    expect(answerComment(c, FACTS, "2026-12-25")!.careful).toBe(true),
  );
  it.each(["每次来都不会踩雷，好吃", "真的很好吃！", "Merci, délicieux"])("« %s » reste un compliment", (c) =>
    expect(head(c)).toBe("Compliment"),
  );
  it.each([
    ["需要预定吗", "réservation"],
    ["今晚还有位子吗？", "réservation"],
    ["圣诞节开吗", "horaires"],
    ["在巴黎几区？", "adresse"],
    ["可以付现金吗", "paiement"],
    ["甜点含坚果吗", "Allergie"],
  ])("« %s » : %s", (c, h) => expect(head(c)).toContain(h));
});
