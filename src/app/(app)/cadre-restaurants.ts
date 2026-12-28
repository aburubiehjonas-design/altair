/** Choix du restaurant dans l'en-tête (voir `layout.tsx`). */
import { requestPathAndSearch, type requirePage } from "@/lib/auth/session";
import { cookies } from "next/headers";
import { listEstablishments } from "@/lib/services/account/structure";
import { ESTABLISHMENT_COOKIE, lienHorsAcces, rememberedEstablishment } from "@/lib/web/establishment-choice";
import type { RestaurantGroup } from "@/components/shell/restaurant-switcher";

/**
 * Choix du bouton « Restaurant » (v0.333) : les établissements de la société en cours (et « Tous » s'il y en a plusieurs),
 * puis les autres sociétés du compte. Rien à choisir (un seul restaurant) : pas de bouton.
 */
export async function restaurantChoices(
  s: Awaited<ReturnType<typeof requirePage>>,
): Promise<{ current: string; groups: RestaurantGroup[] } | null> {
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  const others = s.orgs.filter((o) => o.id !== s.org.id);
  if (ests.length < 2 && !others.length) return null;
  // Choix retenu ; le restaurant de la page (« ?e= », UX-10) passe devant dans `RestaurantSwitcher`, qui suit l'adresse.
  const ids = ests.map((e) => e.id);
  const remembered = rememberedEstablishment((await cookies()).get(ESTABLISHMENT_COOKIE)?.value, ids);
  const groups: RestaurantGroup[] = [
    {
      label: s.org.name,
      options: [
        // « Tous » (audit ACHATS-002) : le bouton reste lisible sur un téléphone étroit.
        ...(ests.length > 1 ? [{ value: "e:all", label: "Tous" }] : []),
        ...ests.map((e) => ({ value: `e:${e.id}`, label: e.name })),
      ],
    },
  ];
  if (others.length)
    groups.push({ label: "Autres sociétés", options: others.map((o) => ({ value: `o:${o.id}`, label: o.name })) });
  const current = remembered
    ? `e:${remembered}`
    : ests.length > 1
      ? "e:all"
      : ests[0]
        ? `e:${ests[0].id}`
        : `o:${s.org.id}`;
  return { current, groups: groups.filter((g) => g.options.length) };
}

/** Avertissement d'un lien vers un restaurant hors des accès du compte (C07-201) ; la liste est déjà lue par l'en-tête. */
export async function avisLienHorsAcces(s: Awaited<ReturnType<typeof requirePage>>) {
  const recherche = (await requestPathAndSearch()).split("?")[1] ?? "";
  if (!recherche) return null;
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  return lienHorsAcces(recherche, ests, s.orgs.length > 1);
}
