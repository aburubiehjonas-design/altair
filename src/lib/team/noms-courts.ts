/**
 * « Karim M. » : prénom et début du nom, là où la place manque. Dans une grande équipe, deux personnes portaient le même nom
 * court et l'une recevait le shift de l'autre (tour 200) : le nom s'allonge alors juste assez, « Karim Ma. » et « Karim Mo. ».
 */
type Nomme = { id: string; firstName: string; lastName: string };

const cle = (s: string) => s.trim().toLocaleLowerCase("fr");

export function nomsCourts(people: readonly Nomme[]): Map<string, string> {
  const memePrenom = new Map<string, Nomme[]>();
  for (const p of people) {
    const k = cle(p.firstName);
    memePrenom.set(k, [...(memePrenom.get(k) ?? []), p]);
  }
  return new Map(
    people.map((p) => {
      const nom = [...p.lastName.trim()];
      const autres = memePrenom.get(cle(p.firstName))!.filter((x) => x.id !== p.id);
      const debut = (n: number) => nom.slice(0, n).join("");
      let n = 1;
      while (n < nom.length && autres.some((x) => cle(x.lastName).startsWith(cle(debut(n))))) n++;
      return [p.id, `${p.firstName} ${debut(n).trim()}${n < nom.length || n === 1 ? "." : ""}`] as const;
    }),
  );
}
