import "server-only";
import { redirect } from "next/navigation";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { parseScope } from "@/lib/web/scope";
import { cookies } from "next/headers";
import { ESTABLISHMENT_COOKIE, choixDepuisFiche, rememberedEstablishment } from "@/lib/web/establishment-choice";

export async function loadScope(
  ctx: AccessContext,
  sp: Record<string, string | string[] | undefined>,
  opts: {
    allowAll?: boolean;
    allowEmpty?: boolean;
    closedDays?: boolean;
    salesDays?: boolean;
    trenteJours?: boolean;
    today?: string;
  } = {},
) {
  const ests = (await listEstablishments(ctx)).map((r) => ({
    id: r.e.id,
    name: r.e.name,
    companyName: r.companyName,
    city: r.e.city,
    postalCode: r.e.postalCode,
  }));
  // Compte sans établissement (le dernier a été supprimé, v0.156) : les modules n'ont rien à afficher ; la direction est
  // conduite à l'administration pour en créer un, les autres à l'accueil, ou à leur profil s'ils n'ont pas d'accueil : les
  // deux disent pourquoi (C08-250). Avant, chaque page ouvrait le profil sans un mot.
  if (!ests.length && !opts.allowEmpty)
    redirect(
      hasPermission(ctx, "structure.manage")
        ? "/administration?vide=1"
        : hasPermission(ctx, "dashboard.view")
          ? "/"
          : "/profil?vide=1",
    );
  // Bouton « Restaurant » des applications (v0.333) : l'établissement retenu sert quand l'adresse n'en précise pas.
  const remembered = sp.e
    ? null
    : rememberedEstablishment(
        (await cookies()).get(ESTABLISHMENT_COOKIE)?.value,
        ests.map((e) => e.id),
      );
  // Venu d'une fiche (« ?ici= ») : on reste sur le restaurant de cette fiche (C11-101).
  const fiche = choixDepuisFiche(
    sp.e ? undefined : sp.ici,
    remembered,
    ests.map((e) => e.id),
  );
  const parsed = parseScope(
    fiche.choix ? { ...sp, e: fiche.choix } : sp,
    ests.map((e) => e.id),
    { closedDays: opts.closedDays, salesDays: opts.salesDays, trenteJours: opts.trenteJours, today: opts.today },
  );
  let selection = parsed.selection;
  const auto = opts.allowAll === false && selection === "all" && !fiche.defaut;
  if (opts.allowAll === false && selection === "all") selection = fiche.defaut ?? ests[0]?.id ?? "all";
  const establishmentIds = ests.length ? await resolveEstablishmentScope(ctx, selection) : [];
  return {
    establishments: ests,
    selection,
    /** Page d'un seul restaurant, et personne n'en a choisi un : c'est le premier de la liste. */
    auto,
    period: parsed.period,
    error: parsed.error,
    defaulted: parsed.defaulted,
    establishmentIds,
  };
}
