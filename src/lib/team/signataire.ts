/**
 * Est-ce toujours la même personne qui signe ? (audit 360° C07-037)
 * La signature et le paraphe de l'employeur sont ceux d'une personne : quand le président ou le gérant change, ils ne doivent
 * plus être apposés sous le nouveau nom. Une simple différence d'écriture (casse, accents, civilité, ordre, second prénom)
 * n'est pas un changement de personne.
 */
const words = (name: string) =>
  new Set(
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\b(m|mr|mme|mlle|monsieur|madame|mademoiselle)\b\.?/g, " ")
      .split(/[^\p{L}]+/u)
      .filter(Boolean),
  );

export function sameSigner(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = words(a ?? ""),
    y = words(b ?? "");
  // Nom absent d'un côté : rien ne dit que la personne a changé.
  if (!x.size || !y.size) return true;
  const [small, large] = x.size <= y.size ? [x, y] : [y, x];
  return [...small].every((w) => large.has(w));
}
