import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guidesFor, SALARIE_ANSWERS, SALARIE_GUIDES, searchHelp } from "@/lib/help";
import { MY_NOTICES, type Notice, noticeAsked, NOTICES } from "@/lib/help/avis-recus";
import { phrasesOf } from "@/lib/help/guide-phrases";

const GERANT = guidesFor({ can: () => true, open: () => true });
const gerant = (q: string) => searchHelp(q, GERANT);
const salarie = (q: string) => searchHelp(q, SALARIE_GUIDES, 3, SALARIE_ANSWERS);
const pasted = (title: string) => `notification ${title.replace(/^(indique) …/, "$1").replace("…", "12 Paul")}`;

describe("tour 216 : l'aide explique une notification ou un e-mail recopié", () => {
  it("chaque titre expliqué est encore écrit par ALTAIR", () => {
    const words = (n: Notice, t: string) => {
      const code = readFileSync(n.from, "utf8");
      // `écart${n > 1 ? "s" : ""}` s'écrit au singulier et au pluriel.
      const forms = ["", "s"].map((end) => code.replace(/\$\{[^{}]+ > 1 \? "s" : ""\}/g, end));
      const parts = n.code ?? t.split("…").map((part) => part.trim());
      return forms.some((f) => parts.every((part) => f.includes(part)));
    };
    const gone = NOTICES.flatMap((n) => n.titles.filter((t) => !words(n, t)).map((t) => `${n.from} : ${t}`));
    expect(gone).toEqual([]);
  });

  it("chaque titre reçoit sa propre explication, dans les deux espaces", () => {
    const wrong = (list: readonly Notice[], ask: typeof gerant) =>
      list.flatMap((n) => n.titles.filter((t) => ask(pasted(t)).states?.label !== n.label));
    expect(wrong(NOTICES, gerant)).toEqual([]);
    expect(wrong(MY_NOTICES, salarie)).toEqual([]);
  }, 60_000);

  it("une notification reçue avant un changement de nom est encore reconnue (C07-262)", () => {
    const old = NOTICES.flatMap((n) => (n.anciens ?? []).map((t) => [t, n.label] as const));
    expect(old.length).toBeGreaterThan(0);
    for (const [t, label] of old) expect(gerant(pasted(t)).states?.label, t).toBe(label);
  });

  it("chaque guide proposé existe dans le bon espace", () => {
    const missing = (list: readonly Notice[], guides: readonly { slug: string }[]) =>
      list.filter((n) => n.guide && !guides.some((g) => g.slug === n.guide)).map((n) => n.guide);
    expect(missing(NOTICES, GERANT)).toEqual([]);
    expect(missing(MY_NOTICES, SALARIE_GUIDES)).toEqual([]);
  });

  it("les phrases sont courtes et sans mot technique", () => {
    const bad = NOTICES.filter((n) => n.text.length > 230 || /token|synchronis|erreur \d|—/.test(n.text));
    expect(bad.map((n) => n.label)).toEqual([]);
  });

  it.each([
    ["Planning non remis à Paul Martin", "changer-les-infos-dun-salarie"],
    ["j'ai reçu un mail nouvelle connexion à votre compte altair mais c'est pas moi", "changer-son-mot-de-passe"],
    ["Commande 22 non remise à Metro", "changer-la-fiche-dun-fournisseur"],
    ["Devis à valider : four", "refuser-un-devis-de-reparation"],
    ["que veut dire la notification panne rouverte", "suivre-une-panne"],
  ])("« %s »", (q, guide) => {
    const hits = gerant(q);
    expect(hits.states?.list).toHaveLength(1);
    expect(hits.guides[0]?.slug).toBe(guide);
  });

  it.each([
    "comment valider un devis",
    "un produit rappelé à la radio",
    "comment faire une demande d'avoir",
    "je veux transmettre un avis",
    "livraison en retard",
    "oubli de pointage",
  ])("« %s » reste une question ordinaire", (q) => {
    expect(noticeAsked(q)).toBeNull();
  });

  it("aucune question connue de l'aide n'est prise pour une notification", () => {
    const taken = [
      ...GERANT.flatMap((g) => phrasesOf(g.slug)).filter((p) => noticeAsked(p)),
      ...SALARIE_GUIDES.flatMap((g) => phrasesOf(g.slug)).filter((p) => noticeAsked(p, MY_NOTICES)),
    ];
    expect(taken).toEqual([]);
  });

  it("un e-mail douteux reçoit d'abord le conseil de prudence", () => {
    for (const ask of [gerant, salarie])
      expect(ask("est-ce que ce mail vient vraiment d'altair").missing).toMatch(/Ne touchez aucun lien/);
  });
});
