import { deNom } from "@/lib/format/lieu";
import Link from "next/link";
import { History, Pencil } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { Alert, Badge, Card, CardTitle } from "@/components/ui/primitives";
import { LongList } from "@/components/ui/long-list";
import { comptesRanges } from "@/lib/platform/comptes-ranges";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { pluriel } from "@/lib/format/pluriel";
import { PACK_CODES, PACK_LABEL } from "@/lib/modules/packs";
import { assistanceDuration } from "@/lib/platform/assistance";
import { setClientModulesAction } from "../actions";
import { AdminDialog } from "../admin-dialog";
import { AssistButton } from "../assist-button";
import { dateTimeFr, iconButton, num } from "../tabs";
import type { FicheClient } from "./fiche-donnees";

/** Modules ouverts au client et ce qu'il en fait. */
export function ModulesEtUsage({ c, packs, usage }: Pick<FicheClient, "c" | "packs" | "usage">) {
  return (
    <Card data-modules-client>
      <CardTitle
        hint="Ce que le restaurant voit dans ALTAIR"
        action={
          <AdminDialog
            id="modules"
            title={`Modules de « ${c.name} »`}
            triggerClass={`${iconButton} shrink-0 pointer-coarse:h-11`}
            trigger={
              <>
                <Pencil className="h-3.5 w-3.5" aria-hidden />
                Changer
              </>
            }
          >
            <ActionForm
              action={setClientModulesAction}
              hidden={{ organizationId: c.id }}
              submit="Enregistrer les modules"
              pending="…"
            >
              <p className="text-muted">
                À faire à la demande du restaurant. Un module retiré est masqué, ses données restent et reviennent si
                vous le remettez. Le changement est écrit à son journal.
              </p>
              {usage.upcomingTables > 0 && packs.includes("marketing") && (
                <Alert tone="warning" title={`${pluriel(usage.upcomingTables, "réservation")} à venir`}>
                  Sans Marketing, le restaurant n&apos;en voit plus la liste, et sa réservation en ligne se ferme.
                </Alert>
              )}
              {packs.map((p) => (
                <input key={p} type="hidden" name="seen" value={p} />
              ))}
              {PACK_CODES.map((p) => (
                <label key={p} className="flex min-h-9 items-center gap-2 pointer-coarse:min-h-11">
                  <input
                    type="checkbox"
                    name="packs"
                    value={p}
                    defaultChecked={packs.includes(p)}
                    className="h-4 w-4 accent-[var(--color-accent)]"
                  />
                  {PACK_LABEL[p]}
                </label>
              ))}
            </ActionForm>
          </AdminDialog>
        }
      >
        Modules et usage
      </CardTitle>
      <ul className="divide-y divide-border text-sm">
        {packs.map((p) => {
          const n = usage.modules.find((m) => m.module === PACK_LABEL[p])?.actions ?? 0;
          return (
            <li key={p} className="flex items-center justify-between gap-3 py-2 first:pt-0">
              <span className="font-medium">{PACK_LABEL[p]}</span>
              <span className="num text-xs text-muted">
                {n ? `${pluriel(num(n), "action")} en 30 jours` : "Pas utilisé ces 30 jours"}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">
        {pluriel(num(usage.people30), "personne active", "personnes actives")} en 30 jours · dernière action :{" "}
        {usage.lastActionAt ? dateTimeFr(usage.lastActionAt) : "aucune"}
      </p>
      {usage.requests.total > 0 && (
        <Link
          href={`/plateforme/demandes?filtre=toutes&client=${c.id}`}
          className="mt-1 inline-flex min-h-8 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-11"
        >
          {pluriel(num(usage.requests.total), "demande envoyée", "demandes envoyées")}
          {usage.requests.waiting ? `, ${usage.requests.waiting} à traiter` : ""}
        </Link>
      )}
    </Card>
  );
}

/** Comptes du client ; « Se connecter » n'est proposé que sur un compte ouvert et non protégé. */
export function Comptes({ c, protectedOrg }: Pick<FicheClient, "c" | "protectedOrg">) {
  return (
    <Card>
      <CardTitle hint={pluriel(c.members.length, "compte")}>Comptes</CardTitle>
      <div className="text-sm" data-comptes>
        <LongList
          placeholder="Chercher un compte"
          empty="Aucun compte ne correspond."
          filterClassName="mb-3"
          itemClassName="py-2.5 first:pt-0"
          rows={comptesRanges(c.members).map((m) => ({
            id: m.userId,
            search: `${m.displayName} ${m.email} ${ROLE_LABEL[m.role as Role] ?? m.role}`,
            node: (
              <div className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5">
                    {m.disabled || m.platformAdmin || protectedOrg ? (
                      <span className="font-medium">{m.displayName}</span>
                    ) : (
                      // Débloquer, envoyer un mot de passe ou déconnecter ses appareils : à un geste de la fiche (C14-260).
                      <Link
                        href={`/plateforme/comptes?q=${encodeURIComponent(m.displayName)}`}
                        className="inline-flex min-h-8 items-center font-medium text-accent hover:underline pointer-coarse:min-h-11"
                      >
                        {m.displayName}
                      </Link>
                    )}
                    <span className="text-xs text-muted">{ROLE_LABEL[m.role as Role] ?? m.role}</span>
                    {m.unconfirmed && <Badge tone="warning">Adresse non confirmée</Badge>}
                    {m.mailRefused && <Badge tone="danger">E-mails refusés</Badge>}
                    {m.disabled && <Badge tone="neutral">Désactivé</Badge>}
                    {m.platformAdmin && <Badge tone="info">Admin ALTAIR</Badge>}
                  </span>
                  <span className="block break-all text-xs text-muted">{m.email}</span>
                  <span className="block text-xs text-muted">Dernière connexion : {dateTimeFr(m.lastLoginAt)}</span>
                </span>
                {!c.suspendedAt && !m.disabled && !m.platformAdmin && !protectedOrg && (
                  <AssistButton
                    organizationId={c.id}
                    clientName={c.name}
                    userId={m.userId}
                    accountName={m.displayName}
                    className={`${iconButton} shrink-0`}
                    iconOnly
                  />
                )}
              </div>
            ),
          }))}
        />
      </div>
    </Card>
  );
}

/** Les dernières connexions d'ALTAIR sur ce compte. */
export function Assistances({ visits }: Pick<FicheClient, "visits">) {
  return (
    <Card data-assistances>
      <CardTitle hint="Relu dans le journal du client · 20 dernières">
        <span className="inline-flex items-center gap-2">
          <History className="h-4 w-4 text-muted" aria-hidden />
          Assistances
        </span>
      </CardTitle>
      {visits.length === 0 ? (
        <p className="text-sm text-muted">Aucune assistance sur ce compte.</p>
      ) : (
        <ul className="divide-y divide-border text-sm">
          {visits.map((v) => (
            <li key={v.startedAt.toISOString()} className="py-2.5 first:pt-0 last:pb-0">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">{dateTimeFr(v.startedAt)}</span>
                <span className="text-xs text-muted">{assistanceDuration(v)}</span>
              </p>
              <p className="text-xs text-muted">
                {[v.adminName, v.accountName ? `compte ${deNom(v.accountName)}` : null].filter(Boolean).join(" · ")}
              </p>
              {v.reason && <p className="mt-0.5 text-xs text-fg">Motif : {v.reason}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
