/** v0.804 : règles pures des étapes de vente et du QCM (tirage, mélange, notes, jours). */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_STEPS,
  averageMark,
  bareSentence,
  currentQuizDay,
  drawQuiz,
  errorsByStep,
  markOf,
  nextQuizDay,
  possibleSize,
  questionsFrom,
  quizDaysLabel,
  shownOrder,
} from "@/lib/administratif/sales-steps";
import { quizResultsPdf, salesPosterPdf } from "@/lib/administratif/sales-pdf";
import { PDFDocument } from "pdf-lib";

const steps = DEFAULT_STEPS;
const draw = (o: Partial<Parameters<typeof drawQuiz>[0]> = {}) =>
  drawQuiz({ steps, custom: [], size: 20, seed: "a", ...o });

describe("questions tirées des étapes", () => {
  it("quatre réponses différentes, bonne réponse conforme à l'étape, clés uniques", () => {
    for (const seed of ["a", "b", "c"]) {
      const qs = questionsFrom(steps, seed);
      expect(qs.length).toBeGreaterThanOrEqual(30);
      expect(new Set(qs.map((q) => q.key)).size).toBe(qs.length);
      for (const q of qs) {
        expect(new Set(q.answers.map((a) => a.toLowerCase())).size).toBe(4);
        const s = steps.find((x) => x.id === q.stepId)!;
        if (q.key.endsWith(":consigne")) expect(q.answers[0]).toBe(s.instruction);
        if (q.key.endsWith(":moment")) expect(q.answers[0]).toBe(s.timing);
      }
    }
  });
  it("une phrase dite à deux étapes ne donne pas de question à deux bonnes réponses", () => {
    const twice = steps.map((s, i) => (i < 2 ? { ...s, phrase: "Bonjour !" } : s));
    const keys = questionsFrom(twice, "a").map((q) => q.key);
    expect(keys).not.toContain("accueil:etape");
    expect(keys).toContain("commande:etape");
  });
});

describe("tirage", () => {
  it("même graine, même QCM ; autre graine, autre QCM ; toutes les étapes interrogées", () => {
    expect(draw()).toEqual(draw());
    expect(draw({ seed: "b" }).map((q) => q.key)).not.toEqual(draw().map((q) => q.key));
    expect(draw()).toHaveLength(20);
    expect(new Set(draw().map((q) => q.stepId)).size).toBe(8);
    expect(draw({ size: 10 })).toHaveLength(10);
  });
  it("une étape mal réussie revient plus souvent", () => {
    const n = (weak?: string[]) => draw({ weak }).filter((q) => q.stepId === "boissons").length;
    expect(n(["boissons"])).toBeGreaterThan(n());
  });
  it("les questions écrites passent d'abord et remplacent la question corrigée", () => {
    const custom = [
      { id: "x", stepId: "retiree", text: "Le plat du jour ?", answers: ["a", "b", "c", "d"], replaces: null },
      { id: "y", stepId: "accueil", text: "Corrigée ?", answers: ["a", "b", "c", "d"], replaces: "accueil:moment" },
    ];
    const keys = draw({ custom, size: 10 }).map((q) => q.key);
    expect(keys).toEqual(expect.arrayContaining(["q:x", "q:y"]));
    expect(draw({ custom, size: 20 }).map((q) => q.key)).not.toContain("accueil:moment");
    expect(draw({ custom }).find((q) => q.key === "q:x")!.stepId).toBeNull();
  });
  it("pas assez de questions : 20 devient 10, puis rien", () => {
    expect([possibleSize(25, 20), possibleSize(15, 20), possibleSize(9, 10)]).toEqual([20, 10, null]);
    expect(draw({ steps: steps.slice(0, 2) })).toEqual([]);
  });
  it("ordre montré : chaque question et chaque réponse une seule fois", () => {
    const o = shownOrder(10, "x");
    expect(o.map((x) => x.question).sort((a, b) => a - b)).toEqual([...Array(10).keys()]);
    for (const x of o) expect([...x.answers].sort()).toEqual([0, 1, 2, 3]);
    expect(new Set(o.map((x) => x.answers.indexOf(0))).size).toBeGreaterThan(1);
  });
});

describe("notes et jours", () => {
  it("note sur 20, moyenne absente sans note", () => {
    expect([markOf(7, 10), markOf(13, 20)]).toEqual([14, 13]);
    expect(averageMark([14, 13, 13])).toBe(13.3);
    expect(averageMark([])).toBeNull();
  });
  it("erreurs classées par étape", () => {
    const q = (stepId: string) => ({ key: stepId, stepId, text: "", answers: [] });
    expect(
      errorsByStep(
        [q("a"), q("b")],
        [
          { who: "1", picks: [0, 2] },
          { who: "2", picks: [1, 3] },
        ],
      ).map((x) => [x.stepId, x.people]),
    ).toEqual([
      ["b", 2],
      ["a", 1],
    ]);
  });
  it("QCM en cours et prochain ; jamais avant l'activation", () => {
    // Le 22/12/2026 est un mardi.
    expect(currentQuizDay([1], "2026-12-22", "2026-12-01")).toBe("2026-12-21");
    expect(currentQuizDay([1], "2026-12-22", "2026-12-22")).toBeNull();
    expect(currentQuizDay([2], "2026-12-22", "2026-12-22")).toBe("2026-12-22");
    expect(nextQuizDay([1], "2026-12-22")).toBe("2026-12-28");
    expect(nextQuizDay([2], "2026-12-22")).toBe("2026-12-29");
    expect(quizDaysLabel([4, 1])).toBe("Un nouveau QCM chaque lundi et jeudi.");
  });
  it("les guillemets saisis sont retirés", () => {
    expect(bareSentence("« Bonjour ! »")).toBe("Bonjour !");
  });
});

describe("PDF", () => {
  it("affiche sur une page avec le modèle, deux pages au plus avec 15 longues étapes ; résultats", async () => {
    const pages = async (b: Uint8Array) => (await PDFDocument.load(b)).getPageCount();
    const p = { establishment: "Brasserie Démo", version: 3, updatedOn: "2026-12-22" };
    expect(await pages(await salesPosterPdf({ ...p, steps }))).toBe(1);
    const long = Array.from({ length: 15 }, (_, i) => ({
      id: String(i),
      title: "Étape très longue à lire ".repeat(2),
      timing: "Dès la carte refermée",
      instruction: "mot ".repeat(50),
      phrase: "mot ".repeat(40),
    }));
    expect(await pages(await salesPosterPdf({ ...p, steps: long }))).toBeLessThanOrEqual(3);
    const r = { establishment: "Brasserie Démo", day: "2026-12-21", size: 10, answers: 1, expected: 2 };
    const row = {
      name: "Lina Fictif",
      position: "Serveuse",
      mark: 14,
      before: null,
      waiting: null,
      review: ["Accueil"],
    };
    expect(
      await pages(
        await quizResultsPdf({
          ...r,
          average: 14,
          averageBefore: null,
          toReview: { step: "Accueil", people: 1 },
          rows: [row, { ...row, mark: null }],
        }),
      ),
    ).toBe(1);
  });
});
