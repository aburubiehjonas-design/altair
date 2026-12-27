import { deLieu } from "@/lib/format/lieu";
import Link from "next/link";
import { Mail, Network, Phone, X } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Card, CardTitle, Select } from "@/components/ui/primitives";
import { LongList } from "@/components/ui/long-list";
import { formatPhone, telHref } from "@/lib/contact";
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import { pluriel } from "@/lib/format/pluriel";
import { formatSiret } from "@/lib/platform/assistance";
import { setEstablishmentStyleAction } from "../actions";
import { AdminCodeField } from "../admin-code-field";
import { AdminDialog } from "../admin-dialog";
import { addEstablishmentToGroupAction, removeEstablishmentFromGroupAction } from "../groupes/actions";
import { GroupRequestField } from "../groupes/group-request-field";
import { iconButton } from "../tabs";
import type { Client, FicheClient } from "./fiche-donnees";

type Etablissement = Client["establishments"][number];
type Groupes = FicheClient["allGroups"];

/** Groupes de l'établissement : en retirer un, en ajouter un parmi ceux qui restent (`free`). */
function GroupesDuRestaurant({ e, free }: { e: Etablissement; free: Groupes }) {
  return (
    <>
      {e.groups.map((g) => (
        <span
          key={g.id}
          className="inline-flex min-h-8 items-center gap-1 rounded-full bg-surface-2 pl-3 pr-1 text-xs"
          data-groupes-etablissement
        >
          <Network className="h-3.5 w-3.5 text-muted" aria-hidden />
          <Link
            href={`/plateforme/groupes/${g.id}`}
            className="inline-flex min-h-8 items-center font-medium hover:text-accent pointer-coarse:min-h-11"
          >
            {g.name}
          </Link>
          <ActionForm
            action={removeEstablishmentFromGroupAction}
            hidden={{ groupId: g.id, establishmentId: e.id }}
            pending="…"
            className="space-y-0"
            confirm={`Retirer ${e.name} du groupe ${g.name} ?`}
            buttonClass="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted pointer-coarse:h-11 pointer-coarse:w-11 hover:bg-surface hover:text-danger"
            submit={
              <>
                <X className="h-3.5 w-3.5" aria-hidden />
                <span className="sr-only">
                  Retirer {e.name} du groupe {g.name}
                </span>
              </>
            }
          />
        </span>
      ))}
      {free.length > 0 && (
        <AdminDialog
          id={`groupe-${e.id}`}
          title={`Ajouter ${e.name} à un groupe`}
          triggerClass={iconButton}
          triggerLabel={`Ajouter au groupe : ${e.name}`}
          trigger={
            <>
              <Network className="h-3.5 w-3.5" aria-hidden />
              Ajouter au groupe
            </>
          }
        >
          <ActionForm
            action={addEstablishmentToGroupAction}
            hidden={{ establishmentId: e.id }}
            submit="Ajouter au groupe"
            pending="…"
          >
            <label htmlFor={`groupe-sel-${e.id}`} className="mb-1 block text-xs font-medium text-muted">
              Groupe pour {e.name}
            </label>
            <Select id={`groupe-sel-${e.id}`} name="groupId" className="h-10 w-full text-sm" data-ajout-groupe>
              {free.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
            <GroupRequestField id={`demande-${e.id}`} />
            <AdminCodeField id={`code-groupe-${e.id}`} />
          </ActionForm>
        </AdminDialog>
      )}
    </>
  );
}

/** Type de restaurant, changé sur place. */
function TypeDeRestaurant({ e }: { e: Etablissement }) {
  return (
    <ActionForm
      action={setEstablishmentStyleAction}
      hidden={{ establishmentId: e.id }}
      submit="OK"
      pending="…"
      buttonClass={iconButton}
      className="flex max-w-full items-center gap-1.5 space-y-0"
    >
      <label htmlFor={`style-${e.id}`} className="sr-only">
        Type de restaurant {deLieu(e.name)}
      </label>
      <Select
        id={`style-${e.id}`}
        name="style"
        defaultValue={e.restaurantStyle ?? ""}
        className="h-8 w-full min-w-0 text-xs sm:w-64 pointer-coarse:h-11"
        data-restaurant-style
      >
        <option value="">Type de restaurant : non précisé</option>
        {Object.entries(RESTAURANT_STYLES).map(([k, label]) => (
          <option key={k} value={k}>
            {label}
          </option>
        ))}
      </Select>
    </ActionForm>
  );
}

/** Un établissement : où il est, qui appeler, ses groupes et son type. */
function Restaurant({ e, company, allGroups }: { e: Etablissement; company: string | undefined; allGroups: Groupes }) {
  const free = allGroups.filter((g) => !e.groups.some((x) => x.id === g.id));
  return (
    <>
      <p className="font-medium">{e.name}</p>
      <p className="text-xs text-muted">
        {[e.city, company, e.siret ? `SIRET ${formatSiret(e.siret)}` : null].filter(Boolean).join(" · ")}
      </p>
      {(e.contactPhone || e.contactEmail) && (
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
          {e.contactPhone && (
            <a
              href={telHref(e.contactPhone)}
              className="inline-flex min-h-8 items-center gap-1 text-accent hover:underline pointer-coarse:min-h-11"
            >
              <Phone className="h-3.5 w-3.5" aria-hidden />
              {formatPhone(e.contactPhone)}
            </a>
          )}
          {e.contactEmail && (
            <a
              href={`mailto:${e.contactEmail}`}
              className="inline-flex min-h-8 items-center gap-1 text-accent hover:underline pointer-coarse:min-h-11"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden />
              {e.contactEmail}
            </a>
          )}
        </p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <GroupesDuRestaurant e={e} free={free} />
        <TypeDeRestaurant e={e} />
      </div>
    </>
  );
}

/** Établissements du client. */
export function Etablissements({ c, allGroups }: Pick<FicheClient, "c" | "allGroups">) {
  const companyName = new Map(c.companies.map((x) => [x.id, x.legalName]));
  return (
    <Card>
      <CardTitle hint={pluriel(c.establishments.length, "établissement")}>Établissements</CardTitle>
      {c.establishments.length === 0 ? (
        <p className="text-sm text-muted">Aucun établissement.</p>
      ) : (
        <div className="text-sm" data-etablissements>
          <LongList
            placeholder="Chercher un établissement"
            empty="Aucun établissement ne correspond."
            filterClassName="mb-3"
            itemClassName="py-3 first:pt-0"
            rows={c.establishments.map((e) => ({
              id: e.id,
              search: [e.name, e.city, companyName.get(e.companyId), e.siret].filter(Boolean).join(" "),
              node: <Restaurant e={e} company={companyName.get(e.companyId)} allGroups={allGroups} />,
            }))}
          />
        </div>
      )}
    </Card>
  );
}
