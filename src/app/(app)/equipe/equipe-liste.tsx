/** Page Équipe : une carte par salarié au téléphone, un tableau à l'ordinateur. */
import { Ensuite } from "@/components/ui/ensuite";
import Link from "next/link";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { listEmployees, teamAccounts } from "@/lib/services/team/team-lecture";
import { Badge } from "@/components/ui/primitives";
import { InviteButton } from "./invite-button";
import { formatPhone, telHref } from "@/lib/contact";
import { initials, LEAD_ROLES } from "./equipe-commun";

type Comptes = Awaited<ReturnType<typeof teamAccounts>>;

/** Un salarié, avec le rôle et l'invitation de son compte. */
export type LigneEquipe = {
  employee: Awaited<ReturnType<typeof listEmployees>>[number]["employee"];
  establishmentName: Awaited<ReturnType<typeof listEmployees>>[number]["establishmentName"];
  r: Role | null;
  account: NonNullable<ReturnType<Comptes["get"]>> | undefined;
};

export function ListeEquipe({ lignes, canManage }: { lignes: LigneEquipe[]; canManage: boolean }) {
  return (
    <>
      {/* Téléphone (UX-25) : une carte par salarié ; le tableau reste à l'ordinateur. */}
      <ul
        className="divide-y divide-border overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface md:hidden"
        data-team-cards
      >
        {lignes.map((x) => (
          <CarteSalarie key={x.employee.id} {...x} />
        ))}
      </ul>
      <div className="overflow-x-auto max-md:hidden" data-team-list>
        <Ensuite telephone>
          {/* Audit design D-17 (v0.754) : sur tablette, l'e-mail et le mobile partagent une colonne « Contact » ; le tableau
                tient dans l'écran sans défiler de côté, et rien n'est retiré. */}
          <table className="w-full min-w-[700px] border-separate border-spacing-0 text-sm xl:min-w-[860px]">
            <thead>
              <tr className="text-left text-meta font-semibold text-fg">
                <th className="rounded-l-full bg-surface-2 py-3.5 pl-6 pr-3">Collaborateur</th>
                <th className="bg-surface-2 px-3 py-3.5">Rôle</th>
                <th className="bg-surface-2 px-3 py-3.5">
                  <span className="xl:hidden">Contact</span>
                  <span className="max-xl:hidden">Email</span>
                </th>
                <th className="bg-surface-2 px-3 py-3.5 max-xl:hidden">Mobile</th>
                <th className="bg-surface-2 px-3 py-3.5">Rattachement</th>
                <th className="rounded-r-full bg-surface-2 py-3.5 pl-3 pr-6">Invitation</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((x) => (
                <RangeeSalarie key={x.employee.id} {...x} canManage={canManage} />
              ))}
            </tbody>
          </table>
        </Ensuite>
      </div>
    </>
  );
}

function CarteSalarie({ employee: e, establishmentName, r, account }: LigneEquipe) {
  return (
    <li>
      <Link
        href={`/equipe/${e.id}`}
        className="flex items-center gap-3 px-4 py-3 touch-manipulation hover:bg-surface-2/60"
      >
        <span
          aria-hidden
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent-soft text-meta font-semibold text-accent"
        >
          {initials(e.firstName, e.lastName)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-body font-semibold text-fg [overflow-wrap:anywhere] sm:truncate">
            {e.firstName} {e.lastName.toUpperCase()}
            {e.archivedAt ? " · sorti" : ""}
          </span>
          <span className="block truncate text-meta text-muted">
            {establishmentName}
            {e.team ? ` / ${e.team}` : ""} · {r ? ROLE_LABEL[r] : "Sans accès"}
            {account ? (account.accepted ? " · invitation acceptée" : " · invitation envoyée") : ""}
          </span>
        </span>
      </Link>
    </li>
  );
}

function RangeeSalarie({
  employee: e,
  establishmentName,
  r,
  account,
  canManage,
}: LigneEquipe & { canManage: boolean }) {
  const name = `${e.firstName} ${e.lastName}`;
  return (
    <tr className="[&>td]:border-b [&>td]:border-border">
      <td className="min-w-40 py-3.5 pl-6 pr-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-meta font-bold text-accent"
          >
            {initials(e.firstName, e.lastName)}
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <Link
              href={`/equipe/${e.id}`}
              className="font-medium text-fg underline-offset-2 hover:text-accent hover:underline"
            >
              {e.firstName} {e.lastName.toUpperCase()}
            </Link>
            {e.archivedAt && <Badge className="ml-2">Sorti</Badge>}
          </span>
        </div>
      </td>
      <td className="px-3 py-3.5">
        {r ? (
          <Badge
            tone={LEAD_ROLES.includes(r) ? "accent" : "neutral"}
            className="rounded-2xl text-xs font-medium max-xl:whitespace-normal"
          >
            {ROLE_LABEL[r]}
          </Badge>
        ) : (
          <span className="text-muted">Sans accès</span>
        )}
      </td>
      <CellulesContact e={e} />
      <td className="px-3 py-3.5">
        {establishmentName}
        {e.team ? ` / ${e.team}` : ""}
      </td>
      <td className="py-3.5 pl-3 pr-6">
        {account?.accepted ? (
          <Badge tone="success" className="text-xs font-medium">
            Acceptée
          </Badge>
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1">
            <Badge tone={account ? "info" : undefined} className="text-xs font-medium">
              {account ? "Envoyée" : "Non envoyée"}
            </Badge>
            {/* Toujours là après l'envoi : la ligne se rafraîchit, et le lien à transmettre disparaissait (tour 232). */}
            {canManage && !e.archivedAt && e.email && (
              <InviteButton employeeId={e.id} name={name} envoyee={!!account} />
            )}
          </span>
        )}
      </td>
    </tr>
  );
}

/** E-mail et mobile : une seule colonne sur tablette, deux à l'ordinateur. */
function CellulesContact({ e }: { e: LigneEquipe["employee"] }) {
  return (
    <>
      <td className="min-w-40 px-3 py-3.5 [overflow-wrap:anywhere]">
        {e.email ? (
          <a href={`mailto:${e.email}`} className="hover:text-accent">
            {/* Audit total v0.700 AX-22 (v0.702) : coupure après l'arobase plutôt qu'en plein mot. */}
            {e.email.split("@")[0]}
            <wbr />@{e.email.split("@").slice(1).join("@")}
          </a>
        ) : (
          <span className="text-muted">Non renseigné</span>
        )}
        <span className="num mt-0.5 block whitespace-nowrap text-muted xl:hidden">
          {e.phone ? (
            <a href={telHref(e.phone)} className="hover:text-accent">
              {formatPhone(e.phone)}
            </a>
          ) : (
            "Mobile non renseigné"
          )}
        </span>
      </td>
      <td className="num whitespace-nowrap px-3 py-3.5 max-xl:hidden">
        {e.phone ? (
          <a href={telHref(e.phone)} className="hover:text-accent">
            {formatPhone(e.phone)}
          </a>
        ) : (
          <span className="text-muted">Non renseigné</span>
        )}
      </td>
    </>
  );
}
