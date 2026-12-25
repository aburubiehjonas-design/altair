import { EstablishmentPicker } from "./establishment-picker";
import { RestaurantLink } from "./restaurant-link";

/** Au-delà, les pastilles prenaient tout l'écran du téléphone : une liste déroulante les remplace. */
export const PASTILLES_MAX = 3;

/**
 * Restaurant montré par une page qui n'en montre qu'un : des pastilles jusqu'à trois restaurants, une liste au-delà
 * (audit 360°, C04-200). La page se remet à zéro d'un restaurant à l'autre avec `<Fragment key={est.id}>`.
 */
export function ChoixRestaurant({
  page,
  establishments,
  selected,
}: {
  /** Adresse de la page, sans paramètre. */
  page: string;
  establishments: { id: string; name: string }[];
  selected: string;
}) {
  if (establishments.length < 2) return null;
  if (establishments.length > PASTILLES_MAX)
    return (
      <div className="mb-4">
        <EstablishmentPicker action={page} establishments={establishments} selected={selected} />
      </div>
    );
  return (
    <nav aria-label="Établissement" className="mb-4 flex flex-wrap gap-2">
      {establishments.map((e) => (
        <RestaurantLink
          key={e.id}
          href={`${page}?e=${e.id}`}
          aria-current={e.id === selected ? "page" : undefined}
          className={`inline-flex min-h-11 items-center rounded-full border px-3 py-1.5 text-sm lg:min-h-8 ${e.id === selected ? "border-accent bg-accent-soft font-medium text-accent" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}
        >
          {e.name}
        </RestaurantLink>
      ))}
    </nav>
  );
}
