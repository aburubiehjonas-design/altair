import { describe, expect, it } from "vitest";
import { checkAutoReply } from "@/lib/reputation/reply-safety";

/** Tour 85 : avis étrangers à 4 et 5 ★, qui partent sans relecture. Avis inventés. */
const alone = (text: string) =>
  [4, 5].every((rating) => !checkAutoReply({ rating, text }, "ok", "Le Zinc").hold.length);
const kept = (text: string) =>
  [4, 5].every((rating) => checkAutoReply({ rating, text }, "ok", "Le Zinc").hold.length > 0);

describe("faits graves en langue étrangère (C21-239)", () => {
  it.each([
    "Avisé de mi alergia y aun así me sirvieron frutos secos.",
    "Avevo detto dell'allergia e mi hanno portato le noci.",
    "Avisei da alergia e trouxeram nozes na mesma.",
    "I told them about my allergy and they still brought nuts.",
    "El camarero le dijo a mi mujer un comentario asqueroso.",
    "Il cameriere ha fatto commenti pesanti su mia moglie.",
    "Mein Sohn hat sich am heißen Teller verbrannt.",
    "De ober maakte vieze opmerkingen over mijn vrouw.",
    "Kelner robił obleśne uwagi do mojej żony.",
    "Официант говорил гадости моей жене.",
    "鶏肉が生でした。",
    "服务员对我妻子说了下流的话。",
    "아들이 접시에 데었어요.",
    "وجدت شعرة طويلة في الحساء.",
  ])("attend une personne : %s", (t) => expect(kept(t)).toBe(true));
  it("« bestellt » et « nicht gut » ne sont pas des compliments", () => {
    expect(kept("Auf der Rechnung stand eine Flasche, die wir nie bestellt haben.")).toBe(true);
    expect(kept("Er stond een fles op de rekening die we nooit besteld hebben.")).toBe(true);
    expect(kept("Het was niet goed, er liep een kakkerlak.")).toBe(true);
  });
  it.each([
    "Avisé de mi alergia y me cambiaron el plato, muy amables.",
    "Allergia al glutine: mi hanno portato un menu dedicato, bravissimi.",
    "Trotz Allergie wurde ich toll beraten.",
    "Nicht besser möglich, wir kommen wieder.",
    "Mis hijos no dejaron ni una miga.",
    "I mentioned my allergy and they were wonderful about it.",
    "Wir kamen spät und wurden trotzdem herzlich bedient.",
  ])("part seul : %s", (t) => expect(alone(t)).toBe(true));
});
