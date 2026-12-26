import { aLieu } from "@/lib/format/lieu";
import Link from "next/link";

type Restaurant = { id: string; name: string };

/**
 * Une page ouverte sur un seul restaurant dit aussi ce qui attend dans les autres : « Aucun acompte » cachait la demande
 * d'un salarié d'à côté (Aide, tours 38 et 39). Rien ne s'affiche quand il n'y a rien à faire ailleurs.
 */
export async function Ailleurs({
  here,
  restaurants,
  count,
  label,
  href,
}: {
  /** Restaurant affiché. */ here: string;
  /** Restaurants que ce compte peut ouvrir. */ restaurants: readonly Restaurant[];
  /** Combien attendent dans ce restaurant (service déjà filtré par droit). */ count: (id: string) => Promise<number>;
  /** « 2 demandes à traiter ». */ label: (n: number) => string;
  href: (id: string) => string;
}) {
  const waiting = (
    await Promise.all(restaurants.filter((e) => e.id !== here).map(async (e) => ({ e, n: await count(e.id) })))
  ).filter((x) => x.n > 0);
  if (!waiting.length) return null;
  return (
    <ul className="mb-4 space-y-1 text-sm" data-ailleurs>
      {waiting.map(({ e, n }) => (
        <li key={e.id}>
          <Link
            prefetch={false}
            href={href(e.id)}
            className="inline-flex min-h-11 items-center font-medium text-accent underline underline-offset-2"
          >
            {label(n)} {aLieu(e.name)}
          </Link>
        </li>
      ))}
    </ul>
  );
}
