/** Recherche générale : clients et salariés. */
import { pluriel } from "@/lib/format/pluriel";
import { trouveMots } from "@/lib/format/sans-accent";
import { formatPhone } from "@/lib/contact";
import { listCustomers } from "@/lib/services/reservations/customers";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { frDate, type Recherche } from "@/lib/services/core/search-commun";

/** Clients et salariés. */
export function chercherPersonnes(r: Recherche) {
  const { ctx, today, dbx, family, q, can, ests, chercher } = r;
  if (can("customers.view"))
    chercher("clients", (max) =>
      listCustomers(ctx, { q, today, page: 1, all: !!family }, dbx).then((r) => ({
        key: "clients",
        label: "Clients",
        items: r.rows.slice(0, max).map((c) => ({
          id: c.id,
          title: [c.firstName, c.lastName].filter(Boolean).join(" "),
          detail: [c.vip ? "VIP" : "", `${pluriel(c.visits, "visite")}`, ...c.tags.slice(0, 3)]
            .filter(Boolean)
            .join(" · "),
          href: `/clients/${c.id}`,
          repere: formatPhone(c.phone) || c.email || "sans téléphone ni e-mail",
        })),
      })),
    );

  const named = ({ employee: e }: { employee: { firstName: string; lastName: string; birthName: string } }) =>
    trouveMots(`${e.firstName} ${e.lastName} ${e.birthName}`, q);
  if (can("team.view"))
    chercher("equipe", (max) =>
      listEmployees(ctx, ests, { status: "tous", q }, dbx).then((r) => ({
        key: "equipe",
        label: "Équipe",
        // Les personnes présentes d'abord : des anciens du même nom cachaient celle qui travaille ici (C08-193).
        // « Serveur » tapé pour Léa Serveur : son nom passe avant les personnes dont c'est le poste.
        items: [...r]
          .sort(
            (a, b) =>
              Number(!!a.employee.archivedAt) - Number(!!b.employee.archivedAt) ||
              Number(!named(a)) - Number(!named(b)),
          )
          .slice(0, max)
          .map((x) => ({
            id: x.employee.id,
            title: `${x.employee.firstName} ${x.employee.lastName || x.employee.birthName}`.trim(),
            detail: [x.contract?.position, x.employee.team, x.employee.archivedAt ? "sorti(e) des effectifs" : ""]
              .filter(Boolean)
              .join(" · "),
            href: `/equipe/${x.employee.id}`,
            repere: x.hiredOn ? `depuis le ${frDate(x.hiredOn)}` : `matricule ${x.employee.registryNumber}`,
            est: x.employee.establishmentId,
          })),
      })),
    );
}
