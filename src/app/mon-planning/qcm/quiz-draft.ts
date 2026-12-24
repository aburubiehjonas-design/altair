/** Réponses du QCM en cours, gardées sur le téléphone. Une seule clé : le QCM suivant remplace le précédent. */
export const QUIZ_DRAFT = "altair:qcm-en-cours";
export type QuizDraft = { at: number; picks: (number | null)[] };

/**
 * Brouillon repris seulement pour le même QCM et le même ordre de questions : l'ordre est propre à chaque salarié, un
 * collègue connecté sur le même téléphone repart donc de zéro. Tout contenu douteux donne un QCM vierge.
 */
export function readQuizDraft(
  raw: string | null,
  quizId: string,
  questions: readonly { text: string; answers: readonly string[] }[],
): QuizDraft {
  const blank: QuizDraft = { at: 0, picks: questions.map(() => null) };
  if (!raw) return blank;
  try {
    const d = JSON.parse(raw) as Partial<QuizDraft & { quizId: string; order: string[] }> | null;
    if (d?.quizId !== quizId || JSON.stringify(d.order) !== JSON.stringify(questions.map((q) => q.text))) return blank;
    const { at, picks } = d;
    if (!Array.isArray(picks) || picks.length !== questions.length) return blank;
    const valid = picks.every(
      (p, i) => p === null || (Number.isInteger(p) && p >= 0 && p < questions[i]!.answers.length),
    );
    if (!valid || !Number.isInteger(at) || at! < 0 || at! >= questions.length) return blank;
    // Jamais au-delà de la première question sans réponse.
    const open = picks.indexOf(null);
    return { at: open === -1 ? at! : Math.min(at!, open), picks };
  } catch {
    return blank;
  }
}
