import { describe, expect, it } from "vitest";
import { readQuizDraft } from "@/app/mon-planning/qcm/quiz-draft";

const questions = ["A", "B", "C"].map((text) => ({ text, answers: ["1", "2", "3", "4"] }));
const draft = (o: object = {}) =>
  JSON.stringify({ quizId: "q1", order: ["A", "B", "C"], at: 2, picks: [0, 3, null], ...o });
const blank = { at: 0, picks: [null, null, null] };

describe("QCM : réponses gardées sur le téléphone", () => {
  it("reprend où le salarié en était", () => {
    expect(readQuizDraft(draft(), "q1", questions)).toEqual({ at: 2, picks: [0, 3, null] });
    // Une question sautée ne bloque pas la fin du QCM.
    expect(readQuizDraft(draft({ picks: [0, null, 1] }), "q1", questions).at).toBe(1);
  });
  it("repart de zéro pour un autre QCM, un autre ordre (collègue) ou un contenu abîmé", () => {
    expect(readQuizDraft(null, "q1", questions)).toEqual(blank);
    expect(readQuizDraft(draft(), "q2", questions)).toEqual(blank);
    for (const bad of [{ order: ["B", "A", "C"] }, { picks: [0] }, { picks: [0, 9, null] }, { at: 7 }, { at: "1" }])
      expect(readQuizDraft(draft(bad), "q1", questions)).toEqual(blank);
    for (const raw of ["", "null", "{", "[]"]) expect(readQuizDraft(raw, "q1", questions)).toEqual(blank);
  });
});
