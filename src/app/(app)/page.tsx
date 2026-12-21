import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { landingFor } from "@/lib/shell/navigation";
import { viewOf } from "@/lib/modules/packs";
import { ServiceBriefingCard } from "@/components/home/service-briefing";
import { serviceBriefing } from "@/lib/services/steering/service-briefing";
import { PacksHome } from "./packs-home";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { parseTimeChoice } from "@/lib/home/todo";
import { ModuleChooser } from "./module-chooser";
import { chooserSummary } from "@/lib/services/account/module-packs";
/** « mardi 1 décembre 2026 » à partir d'une date ISO (affichage seul). */
const longDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
export const metadata: Metadata = { title: "Centre de commande" };

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s0 = await requirePage();
  const view = viewOf(s0.org);
  // Administration ALTAIR (v0.234) : l'administrateur principal n'a pas de restaurant ; sans établissement dans le compte
  // ouvert, l'accueil d'un membre de l'équipe ALTAIR (super-administrateur ou pôle) est l'espace administrateur.
  // v0.330 : le compte ALTAIR lui-même (société de test) n'est jamais un restaurant, même s'il garde un établissement.
  if (s0.user.platformAdmin && !s0.tablet && (s0.org.isTest || (await listEstablishments(s0.ctx)).length === 0))
    redirect("/plateforme");
  // Compte « Employé » : son espace remplace le centre de commande.
  // Compte sans centre de commande : sa page d'arrivée (espace salarié, HACCP, ou premier onglet permis, MET-011).
  if (!hasPermission(s0.ctx, "dashboard.view"))
    redirect(landingFor(s0.ctx, { hasEmployee: false, view, centralPurchasing: isCentralPurchasing(s0.user) }));
  // Restaurant inscrit qui n'a pas encore choisi ses modules (v0.348) : écran de choix à la première connexion.
  if (!s0.org.modulesChosenAt && hasPermission(s0.ctx, "structure.manage")) {
    return <ModuleChooser firstName={s0.user.displayName.split(" ")[0] ?? ""} summary={await chooserSummary(s0.ctx)} />;
  }
  // Accueil des modules choisis (le centre de commande Finance et Pilotage a été retiré, v0.742).
  const sp = await searchParams;
  // « Bien démarrer avec ALTAIR » retiré du site (demande du porteur, 05/12/2026).
  // Accueil « À faire » (v0.448) : les tâches des modules cochés, rangées par importance.
  const [todo, briefing] = await Promise.all([
    homeTodo(s0.ctx, view.packs),
    serviceBriefing(s0.ctx, view.packs).catch(() => ({})),
  ]);
  return (
    <PacksHome
      ctx={s0.ctx}
      firstName={s0.user.displayName.split(" ")[0] ?? ""}
      packs={view.packs}
      hiddenNotice={sp.masque === "1"}
      todo={todo}
      time={parseTimeChoice(sp.temps)}
      longDay={longDay(todo.today).replace(/ \d{4}$/, "")}
      manageOpen={sp.modules === "1"}
      central={isCentralPurchasing(s0.user)}
      briefing={<ServiceBriefingCard b={briefing} />}
    />
  );
}
