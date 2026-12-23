import Link from "next/link";
import { horsAlphabetLatin } from "@/lib/format/sans-accent";

/** Noms qu'un PDF écrirait « ?? » : à dire avant d'imprimer, avec la fiche à corriger (audit 360°, C02-013). */
export function LatinNamesNotice({ people }: { people: { id: string; name: string }[] }) {
  const bad = people.filter((p) => horsAlphabetLatin(p.name));
  if (!bad.length) return null;
  return (
    <p
      className="mb-3 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-fg print:hidden"
      data-latin-names
    >
      {bad.length > 1 ? "Ces noms sortiront" : "Ce nom sortira"} en « ? » sur les PDF, écrivez-
      {bad.length > 1 ? "les" : "le"} en lettres latines comme sur la pièce d&apos;identité :{" "}
      {bad.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ", "}
          <Link href={`/equipe/${p.id}`} className="font-semibold underline">
            {p.name}
          </Link>
        </span>
      ))}
      .
    </p>
  );
}
