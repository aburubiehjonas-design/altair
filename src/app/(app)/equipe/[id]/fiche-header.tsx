import Link from "next/link";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { contractKindLabel, contractToShow, endAfterAmendments } from "@/lib/team/hr";
import { cn } from "@/components/ui/cn";
import { Badge } from "@/components/ui/primitives";
import { ChevronRight, Users } from "lucide-react";
import { RowHistory } from "@/components/ui/row-history";
import { LEAD_ROLES, longDay } from "./fiche-format";
import type { EmployeeView } from "./view-data";

/** En-tête de la fiche : identité, contrat en cours, actions. */
export function FicheHeader({ v }: { v: EmployeeView }) {
  const { s, tab, data, chains, canPrivacyExport, role, hierarchy, e, contracts, today } = v;
  // Sans contrat en cours : dates du dernier contrat, ou du prochain, au lieu de « Non renseigné » (CA02-90).
  const { version: current, since } = contractToShow(chains, v.current, today);
  const until = current ? endAfterAmendments(contracts, current).endDate : null;
  return (
    <>
      <section
        className="mb-4 min-w-0 rounded-card bg-surface-2 p-4 sm:mb-6 sm:rounded-sheet sm:p-8"
        data-employee-header
      >
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <span
              aria-hidden
              className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent-soft font-display text-lg sm:h-20 sm:w-20 sm:text-h1 font-bold text-accent"
            >
              {`${e.firstName.trim()[0] ?? ""}${e.lastName.trim()[0] ?? ""}`.toUpperCase()}
            </span>
            <div className="min-w-0">
              <h1 className="break-words text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">
                {e.firstName} {e.lastName.toUpperCase()}
              </h1>
              <p className="mt-1 text-sm text-muted">
                Matricule {e.registryNumber}
                {current ? ` · ${current.position}` : ""}
                {e.archivedAt && <Badge className="ml-2">Sorti des effectifs</Badge>}
              </p>
              <RowHistory ctx={s.ctx} entityType="employee" entityId={e.id} className="mt-1" />
              {hierarchy.supervised.length > 0 && (
                <Link
                  href={`/equipe/${e.id}?onglet=${tab}&fenetre=supervises`}
                  scroll={false}
                  data-supervises
                  className="mt-2 inline-flex items-center gap-2 rounded-full bg-[var(--mod-rh-soft)] px-3 py-1 text-sm font-medium text-[var(--mod-rh)] hover:brightness-95"
                >
                  <Users className="h-4 w-4" aria-hidden /> Responsable de {hierarchy.supervised.length} personne
                  {hierarchy.supervised.length > 1 ? "s" : ""} <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {role ? (
              <Badge
                tone={LEAD_ROLES.includes(role) ? "accent" : "neutral"}
                className="px-3 py-1 text-meta font-medium"
              >
                {ROLE_LABEL[role]}
              </Badge>
            ) : (
              <Badge className="px-3 py-1 text-meta font-medium">Sans accès</Badge>
            )}
            {canPrivacyExport && (
              <details className="text-sm" data-privacy-export>
                <summary className="cursor-pointer font-medium text-accent hover:underline">Export RGPD (ZIP)</summary>
                <div className="mt-2 max-w-xs rounded-xl border border-border bg-surface p-4 text-xs">
                  <p className="mb-2">
                    Cet export contient des données sensibles (numéro de sécurité sociale, IBAN, documents) : il est
                    tracé dans le journal. Vérifiez-le avant de le remettre à la personne.
                  </p>
                  <a
                    href={`/conformite/rgpd/export?salarie=${e.id}`}
                    className="font-medium text-accent hover:underline"
                  >
                    Télécharger l&apos;export
                  </a>
                </div>
              </details>
            )}
          </div>
        </div>
        {/* Au téléphone, ce rappel reste au premier onglet : répété sur les autres, il poussait leur contenu sous l'écran. */}
        <dl
          className={cn(
            "mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:mt-7 sm:grid-cols-3 sm:gap-5 lg:grid-cols-6",
            tab !== "informations" && "max-sm:hidden",
          )}
        >
          {(
            [
              ["Début du contrat", longDay(since)],
              ["Fin du contrat", current ? (until ? longDay(until) : "-") : null],
              ["Type de contrat", current ? contractKindLabel(current.kind) : null],
              ["Établissement", data.establishmentName],
              ["Équipe", e.team],
              [
                "Responsable hiérarchique",
                hierarchy.manager ? (
                  <Link href={`/equipe/${hierarchy.manager.id}`} className="hover:text-accent">
                    {hierarchy.manager.firstName} {hierarchy.manager.lastName}
                  </Link>
                ) : (
                  "-"
                ),
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs font-semibold text-muted sm:text-sm sm:text-fg">{k}</dt>
              <dd className="mt-0.5 break-words first-letter:uppercase sm:mt-1.5">
                {v ?? <span className="text-muted">Non renseigné</span>}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
