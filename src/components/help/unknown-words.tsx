/** « réserver un hôtel » : aucun guide ne parle d'hôtel. On le dit avant de montrer ce qui s'en approche (tour 40). */
export function UnknownWords({ words }: { words: readonly string[] }) {
  if (!words.length) return null;
  const said = words.map((w) => `« ${w} »`).join(" et ");
  return (
    <p className="mb-3 text-body text-fg" data-help-unknown>
      Aucun guide ne contient {words.length > 1 ? "les mots" : "le mot"} {said}. Voici ce qui s&apos;en approche le
      plus.
    </p>
  );
}
