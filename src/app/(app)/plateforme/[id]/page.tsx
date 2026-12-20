import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, History, LogIn, Mail, Pencil, Phone, Trash2, X } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { assistanceHistory, getPlatformClient } from "@/lib/services/platform/platform-admin";
import { formatPhone } from "@/lib/contact";
import { formatSiret } from "@/lib/platform/assistance";
import { listOrganizationSuppliers } from "@/lib/services/platform/platform-catalog";
import { SuppliersCard } from "./suppliers-card";
import { CustomerRefsCard } from "./customer-refs-card";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { listCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Select, tableClass } from "@/components/ui/primitives";
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import {
  cancelClientDeletionAction,
  reactivateOrganizationAction,
  renameClientAction,
  setEstablishmentStyleAction,
  startAssistanceAction,
  suspendOrganizationAction,
} from "../actions";
import { dateFr, dateTimeFr, iconButton } from "../tabs";
import { AdminCodeField } from "../admin-code-field";
import { GroupRequestField } from "../groupes/group-request-field";
import { pluriel } from "@/lib/format/pluriel";
import { listEstablishmentGroups } from "@/lib/services/account/establishment-groups";
import { addEstablishmentToGroupAction, removeEstablishmentFromGroupAction } from "../groupes/actions";
import { platformMetadata } from "@/app/(app)/plateforme/metadata";

export const generateMetadata = platformMetadata("Client · Administration ALTAIR");
export const dynamic = "force-dynamic";

/** Fiche d'un client : actions (se connecter, suspendre, supprimer), établissements et comptes. */
export default async function PlatformClientPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  const { id } = await params;
  const c = await getPlatformClient(s.user.id, id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  // Fournisseurs attribués (v0.231) : réservé au super-administrateur (service relu en base).
  // Base Achats retirée (v0.336) : ni attribution de fournisseurs ni numéros client ici, le restaurant les gère lui-même.
  const base = BASE_ACHATS_ACTIVE ? await listOrganizationSuppliers(s.user.id, id) : null;
  // Numéros client par établissement (v0.296) : super-administrateur, comptes Achats.
  const refs = BASE_ACHATS_ACTIVE && c.modulePacks.includes("achats") ? await listCustomerRefs(s.user.id, id) : null;
  const protectedOrg = c.isTest || c.members.some((m) => m.platformAdmin);
  // Historique des assistances (AD-12) : relu dans le journal du client.
  const visits = await assistanceHistory(s.user.id, id);
  // Qui appeler (AD-11) : le propriétaire (premier inscrit) et les coordonnées de chaque établissement.
  const owner = c.members.find((m) => m.role === "owner" && !m.platformAdmin) ?? null;
  const groups = [...new Map(c.establishments.flatMap((e) => e.groups).map((g) => [g.id, g])).values()];
  // Lier à un groupe depuis la fiche (AD-18) : tous les groupes, sauf pour le compte de démonstration (refusé).
  const allGroups = c.isDemo ? [] : await listEstablishmentGroups(s.user.id);
  const companyName = new Map(c.companies.map((x) => [x.id, x.legalName]));
  return (
    <>
      <Link href="/plateforme" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Clients
      </Link>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">{c.name}</h1>
            {
              <details className="group relative">
                <summary
                  className="grid h-8 w-8 cursor-pointer list-none place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
                  title="Renommer"
                  aria-label="Renommer"
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </summary>
                <div className="absolute left-0 top-10 z-10 w-72 rounded-tile border border-border bg-surface p-3 shadow-float">
                  <ActionForm
                    action={renameClientAction}
                    hidden={{ organizationId: c.id }}
                    submit="Renommer"
                    pending="…"
                  >
                    <label htmlFor="pf-name" className="sr-only">
                      Nouveau nom
                    </label>
                    <Input id="pf-name" name="name" defaultValue={c.name} required minLength={2} maxLength={80} />
                  </ActionForm>
                </div>
              </details>
            }
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted">
            {c.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Actif</Badge>}
            {c.eraseOn && (
              <Badge tone="danger" data-suppression-prevue>
                Effacé le {dateFr(c.eraseOn)}
              </Badge>
            )}
            {c.isTest && <Badge tone="info">Compte ALTAIR</Badge>}
            {c.modulePacks.filter(isPackCode).map((p) => (
              <Badge key={p} tone="accent">
                {PACK_LABEL[p]}
              </Badge>
            ))}
            <span className="ml-1">Créé le {dateFr(c.createdAt)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {!c.suspendedAt && !protectedOrg && (
            <ActionForm
              action={startAssistanceAction}
              hidden={{ organizationId: c.id }}
              className="flex flex-wrap items-center gap-2 space-y-0"
              pending="Connexion…"
              submit={
                <>
                  <LogIn className="h-4 w-4" aria-hidden />
                  Se connecter
                </>
              }
              buttonClass="inline-flex h-10 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
            >
              {/* Motif obligatoire (AD-14, audit cyber CY-09) : écrit au journal du client avec l'assistance. */}
              <label htmlFor="pf-reason" className="sr-only">
                Motif de l&apos;assistance (obligatoire)
              </label>
              <Input
                id="pf-reason"
                name="reason"
                maxLength={200}
                minLength={5}
                required
                placeholder="Motif (obligatoire)"
                className="h-10 w-full sm:w-56"
                data-assistance-reason
              />
            </ActionForm>
          )}
          {c.suspendedAt ? (
            <ActionForm
              action={reactivateOrganizationAction}
              hidden={{ organizationId: c.id }}
              submit="Réactiver"
              pending="…"
              confirm={`Réactiver « ${c.name} » ?`}
              buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong"
            />
          ) : (
            !protectedOrg && (
              <details className="relative">
                <summary className="inline-flex h-10 cursor-pointer list-none items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong">
                  Suspendre
                </summary>
                <div className="absolute right-0 top-12 z-10 w-72 rounded-tile border border-border bg-surface p-3 shadow-float">
                  <ActionForm
                    action={suspendOrganizationAction}
                    hidden={{ organizationId: c.id }}
                    submit="Suspendre"
                    pending="…"
                    buttonClass="inline-flex h-10 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
                  >
                    <p className="text-sm text-muted">
                      Plus personne ne pourra s&apos;y connecter. Rien n&apos;est supprimé.
                    </p>
                    <label htmlFor="pf-suspend-reason" className="mb-1 block text-xs font-medium text-muted">
                      Motif (facultatif, écrit au journal et dans l&apos;e-mail)
                    </label>
                    <Input id="pf-suspend-reason" name="reason" maxLength={300} className="h-9 w-full text-sm" />
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="notify" value="1" defaultChecked className="h-4 w-4" />
                      Prévenir le propriétaire par e-mail
                    </label>
                    <AdminCodeField id="pf-suspend-code" />
                  </ActionForm>
                </div>
              </details>
            )
          )}
          {c.eraseOn && (
            <ActionForm
              action={cancelClientDeletionAction}
              hidden={{ organizationId: c.id }}
              submit="Annuler la suppression"
              pending="…"
              confirm={`Annuler la suppression de « ${c.name} » ? Rien n'a été effacé.`}
              buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong"
            />
          )}
          {!protectedOrg && !c.eraseOn && (
            <Link
              href={`/plateforme/${c.id}/supprimer`}
              className="inline-flex h-10 items-center gap-2 rounded-btn border border-danger/30 bg-surface px-4 text-sm font-semibold text-danger hover:bg-danger/8"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
              Supprimer
            </Link>
          )}
        </div>
      </div>
      <Card className="mb-6" data-fiche-contact>
        <CardTitle hint="Pour rappeler le restaurant">Qui appeler</CardTitle>
        <dl className="grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted">Propriétaire</dt>
            <dd className="font-medium">{owner?.displayName ?? "Donnée manquante"}</dd>
            {owner && (
              <dd>
                <a
                  href={`mailto:${owner.email}`}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden />
                  {owner.email}
                </a>
              </dd>
            )}
          </div>
          <div>
            <dt className="text-xs text-muted">Sociétés</dt>
            {c.companies.length === 0 ? (
              <dd className="text-muted">Aucune société.</dd>
            ) : (
              c.companies.map((x) => (
                <dd key={x.id}>
                  <span className="font-medium">{x.legalName}</span>
                  <span className="num block text-xs text-muted">
                    SIREN {x.siren ? formatSiret(x.siren) : "non renseigné"}
                  </span>
                </dd>
              ))
            )}
          </div>
          <div>
            <dt className="text-xs text-muted">Groupe d&apos;établissements</dt>
            {groups.length === 0 ? (
              <dd className="text-muted">Aucun groupe.</dd>
            ) : (
              groups.map((g) => (
                <dd key={g.id}>
                  <Link href={`/plateforme/groupes/${g.id}`} className="font-medium text-accent hover:underline">
                    {g.name}
                  </Link>
                </dd>
              ))
            )}
          </div>
        </dl>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle hint={pluriel(c.establishments.length, "établissement")}>Établissements</CardTitle>
          {c.establishments.length === 0 ? (
            <p className="text-sm text-muted">Aucun établissement.</p>
          ) : (
            <ul className="divide-y divide-border text-sm" data-etablissements>
              {c.establishments.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="font-medium">{e.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {[e.city, companyName.get(e.companyId), e.siret ? `SIRET ${formatSiret(e.siret)}` : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {(e.contactPhone || e.contactEmail) && (
                      <span className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
                        {e.contactPhone && (
                          <a
                            href={`tel:${e.contactPhone}`}
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            <Phone className="h-3 w-3" aria-hidden />
                            {formatPhone(e.contactPhone)}
                          </a>
                        )}
                        {e.contactEmail && (
                          <a
                            href={`mailto:${e.contactEmail}`}
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            <Mail className="h-3 w-3" aria-hidden />
                            {e.contactEmail}
                          </a>
                        )}
                      </span>
                    )}
                    {e.groups.length > 0 && (
                      <span className="mt-1 flex flex-wrap gap-1" data-groupes-etablissement>
                        {e.groups.map((g) => (
                          <span
                            key={g.id}
                            className="inline-flex items-center gap-1 rounded-full bg-surface-2 py-0.5 pl-2.5 pr-1 text-xs"
                          >
                            <Link href={`/plateforme/groupes/${g.id}`} className="font-medium hover:text-accent">
                              {g.name}
                            </Link>
                            <ActionForm
                              action={removeEstablishmentFromGroupAction}
                              hidden={{ groupId: g.id, establishmentId: e.id }}
                              pending="…"
                              className="space-y-0"
                              buttonClass="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-danger"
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
                      </span>
                    )}
                    {(() => {
                      const free = allGroups.filter((g) => !e.groups.some((x) => x.id === g.id));
                      return free.length > 0 ? (
                        <details className="relative mt-1.5" data-ajout-groupe-details>
                          <summary className={`${iconButton} cursor-pointer list-none`}>Ajouter au groupe</summary>
                          <div className="absolute left-0 top-10 z-10 w-80 rounded-tile border border-border bg-surface p-3 shadow-float">
                            <ActionForm
                              action={addEstablishmentToGroupAction}
                              hidden={{ establishmentId: e.id }}
                              submit="Ajouter au groupe"
                              pending="…"
                            >
                              <label htmlFor={`groupe-${e.id}`} className="mb-1 block text-xs font-medium text-muted">
                                Groupe pour {e.name}
                              </label>
                              <Select
                                id={`groupe-${e.id}`}
                                name="groupId"
                                className="h-9 w-full text-sm"
                                data-ajout-groupe
                              >
                                {free.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name}
                                  </option>
                                ))}
                              </Select>
                              <GroupRequestField id={`demande-${e.id}`} />
                              <AdminCodeField id={`code-groupe-${e.id}`} />
                            </ActionForm>
                          </div>
                        </details>
                      ) : null;
                    })()}
                  </span>
                  <ActionForm
                    action={setEstablishmentStyleAction}
                    hidden={{ establishmentId: e.id }}
                    submit="OK"
                    pending="…"
                    buttonClass={iconButton}
                    className="flex items-center gap-2 space-y-0"
                  >
                    <label htmlFor={`style-${e.id}`} className="sr-only">
                      Type de restaurant de {e.name}
                    </label>
                    <Select
                      id={`style-${e.id}`}
                      name="style"
                      defaultValue={e.restaurantStyle ?? ""}
                      className="h-8 w-48 text-xs"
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
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardTitle>Comptes</CardTitle>
          <div className="overflow-x-auto">
            <table className={tableClass} data-comptes>
              <thead>
                <tr>
                  <th>Nom</th>
                  <th>Rôle</th>
                  <th>Connexion</th>
                  <th>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {c.members.map((m) => (
                  <tr key={m.userId}>
                    <td>
                      <p className="font-medium">{m.displayName}</p>
                      <p className="text-xs text-muted">{m.email}</p>
                    </td>
                    <td>
                      {ROLE_LABEL[m.role as Role] ?? m.role}
                      {m.disabled && (
                        <Badge tone="neutral" className="ml-1.5">
                          Désactivé
                        </Badge>
                      )}
                      {m.platformAdmin && (
                        <Badge tone="info" className="ml-1.5">
                          Admin ALTAIR
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap">{dateTimeFr(m.lastLoginAt)}</td>
                    <td className="text-right">
                      {!c.suspendedAt && !m.disabled && !m.platformAdmin && (
                        <ActionForm
                          action={startAssistanceAction}
                          hidden={{ organizationId: c.id, userId: m.userId }}
                          pending="…"
                          buttonClass={iconButton}
                          submit={
                            <>
                              <LogIn className="h-3.5 w-3.5" aria-hidden />
                              <span className="sr-only">Se connecter en tant que {m.displayName}</span>
                            </>
                          }
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
      <Card className="mt-6" data-assistances>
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
              <li key={v.startedAt.toISOString()} className="py-2.5">
                <p className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{dateTimeFr(v.startedAt)}</span>
                  <span className="text-xs text-muted">
                    {v.minutes === null ? "Fermée au bout de 2 h (sans « Quitter »)" : `${v.minutes} min`}
                  </span>
                </p>
                <p className="text-xs text-muted">
                  {[v.adminName, v.accountName ? `compte de ${v.accountName}` : null].filter(Boolean).join(" · ")}
                </p>
                {v.reason && <p className="mt-0.5 text-xs text-fg">Motif : {v.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {base && c.modulePacks.includes("achats") && (
        <SuppliersCard
          organizationId={c.id}
          restricted={base.restricted}
          assigned={base.assigned}
          suppliers={base.suppliers}
        />
      )}
      {refs && (
        <CustomerRefsCard
          organizationId={c.id}
          establishments={refs.establishments}
          suppliers={refs.suppliers}
          refs={refs.refs}
          missing={refs.missing}
        />
      )}
    </>
  );
}
