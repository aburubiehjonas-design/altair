import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, History, Mail, Network, Pencil, Phone, Trash2, X } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { PACK_CODES, PACK_LABEL, normalizePacks } from "@/lib/modules/packs";
import { PlatformActionError, isPlatformAdmin } from "@/lib/services/platform/platform";
import { assistanceHistory, getPlatformClient } from "@/lib/services/platform/platform-admin";
import { formatPhone } from "@/lib/contact";
import { assistanceDuration, formatSiret } from "@/lib/platform/assistance";
import { listOrganizationSuppliers } from "@/lib/services/platform/platform-catalog";
import { clientBilling } from "@/lib/services/billing/billing-admin";
import { BillingCard } from "./billing-card";
import { SuppliersCard } from "./suppliers-card";
import { CustomerRefsCard } from "./customer-refs-card";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { listCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Select } from "@/components/ui/primitives";
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import {
  cancelClientDeletionAction,
  reactivateOrganizationAction,
  renameClientAction,
  setClientModulesAction,
  setEstablishmentStyleAction,
  suspendOrganizationAction,
} from "../actions";
import { dateFr, dateTimeFr, iconButton, num } from "../tabs";
import { AdminCodeField } from "../admin-code-field";
import { clientUsage } from "@/lib/services/platform/platform-accounts";
import { AdminDialog } from "../admin-dialog";
import { AssistButton } from "../assist-button";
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
  const [visits, usage, billing] = await Promise.all([
    assistanceHistory(s.user.id, id),
    clientUsage(s.user.id, id),
    clientBilling(s.user.id, id),
  ]);
  const packs = normalizePacks(c.modulePacks);
  // Qui appeler (AD-11) : le propriétaire (premier inscrit) et les coordonnées de chaque établissement.
  // Un propriétaire désactivé ne répond plus : le suivant d'abord (C14-052).
  const owners = c.members.filter((m) => m.role === "owner" && !m.platformAdmin);
  const owner = owners.find((m) => !m.disabled) ?? owners[0] ?? null;
  const groups = [...new Map(c.establishments.flatMap((e) => e.groups).map((g) => [g.id, g])).values()];
  // Lier à un groupe depuis la fiche (AD-18) : tous les groupes, sauf pour le compte de démonstration (refusé).
  const allGroups = c.isDemo ? [] : await listEstablishmentGroups(s.user.id);
  const companyName = new Map(c.companies.map((x) => [x.id, x.legalName]));
  const ownerName = owner?.displayName;
  // Qui appeler : en haut sur téléphone, dans la colonne de droite à l'ordinateur.
  const contact = (
    <Card data-fiche-contact>
      <CardTitle hint="Pour rappeler le restaurant">Qui appeler</CardTitle>
      <dl className="grid gap-4 text-sm">
        <div>
          <dt className="text-xs text-muted">Propriétaire</dt>
          <dd className="font-medium">{ownerName ?? "Donnée manquante"}</dd>
          {owner && (
            <dd>
              <a
                href={`mailto:${owner.email}`}
                className="inline-flex min-h-6 items-center gap-1 break-all text-accent hover:underline pointer-coarse:min-h-11"
              >
                <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden />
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
  );
  return (
    <>
      <Link
        href="/plateforme"
        className="mb-3 inline-flex min-h-6 items-center gap-1.5 text-sm text-muted hover:text-fg pointer-coarse:min-h-11"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Tous les clients
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4" data-fiche-entete>
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg">{c.name}</h2>
            <AdminDialog
              id="renommer"
              title={`Renommer « ${c.name} »`}
              triggerLabel="Renommer"
              triggerClass="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
              trigger={<Pencil className="h-4 w-4" aria-hidden />}
            >
              <ActionForm action={renameClientAction} hidden={{ organizationId: c.id }} submit="Renommer" pending="…">
                <label htmlFor="pf-name" className="mb-1 block text-xs font-medium text-muted">
                  Nouveau nom
                </label>
                <Input id="pf-name" name="name" defaultValue={c.name} required minLength={2} maxLength={80} />
              </ActionForm>
            </AdminDialog>
          </div>
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm text-muted">
            {c.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Actif</Badge>}
            {c.eraseOn && (
              <Badge tone="danger" className="whitespace-normal!">
                {c.closureByClient ? "Fermeture demandée par le client, effacé le" : "Effacé le"} {dateFr(c.eraseOn)}
              </Badge>
            )}
            {c.isTest && <Badge tone="info">Compte ALTAIR</Badge>}
            {packs.map((p) => (
              <Badge key={p} tone="accent">
                {PACK_LABEL[p]}
              </Badge>
            ))}
            <span className="ml-1">Créé le {dateFr(c.createdAt)}</span>
          </p>
        </div>
        {!c.suspendedAt && !protectedOrg && owner && !owner.disabled && (
          <AssistButton
            organizationId={c.id}
            clientName={c.name}
            className="inline-flex h-11 items-center gap-2 rounded-btn bg-accent px-5 text-sm font-semibold text-white hover:bg-accent-strong"
          />
        )}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-6">
          <div className="lg:hidden">{contact}</div>
          <Card>
            <CardTitle hint={pluriel(c.establishments.length, "établissement")}>Établissements</CardTitle>
            {c.establishments.length === 0 ? (
              <p className="text-sm text-muted">Aucun établissement.</p>
            ) : (
              <ul className="divide-y divide-border text-sm" data-etablissements>
                {c.establishments.map((e) => {
                  const free = allGroups.filter((g) => !e.groups.some((x) => x.id === g.id));
                  return (
                    <li key={e.id} className="py-3 first:pt-0 last:pb-0">
                      <p className="font-medium">{e.name}</p>
                      <p className="text-xs text-muted">
                        {[e.city, companyName.get(e.companyId), e.siret ? `SIRET ${formatSiret(e.siret)}` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {(e.contactPhone || e.contactEmail) && (
                        <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs">
                          {e.contactPhone && (
                            <a
                              href={`tel:${e.contactPhone}`}
                              className="inline-flex min-h-6 items-center gap-1 text-accent hover:underline pointer-coarse:min-h-11"
                            >
                              <Phone className="h-3.5 w-3.5" aria-hidden />
                              {formatPhone(e.contactPhone)}
                            </a>
                          )}
                          {e.contactEmail && (
                            <a
                              href={`mailto:${e.contactEmail}`}
                              className="inline-flex min-h-6 items-center gap-1 text-accent hover:underline pointer-coarse:min-h-11"
                            >
                              <Mail className="h-3.5 w-3.5" aria-hidden />
                              {e.contactEmail}
                            </a>
                          )}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {e.groups.map((g) => (
                          <span
                            key={g.id}
                            className="inline-flex h-8 items-center gap-1 rounded-full bg-surface-2 pl-3 pr-1 text-xs"
                            data-groupes-etablissement
                          >
                            <Network className="h-3.5 w-3.5 text-muted" aria-hidden />
                            <Link href={`/plateforme/groupes/${g.id}`} className="font-medium hover:text-accent">
                              {g.name}
                            </Link>
                            <ActionForm
                              action={removeEstablishmentFromGroupAction}
                              hidden={{ groupId: g.id, establishmentId: e.id }}
                              pending="…"
                              className="space-y-0"
                              confirm={`Retirer ${e.name} du groupe ${g.name} ?`}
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
                        {free.length > 0 && (
                          <AdminDialog
                            id={`groupe-${e.id}`}
                            title={`Ajouter ${e.name} à un groupe`}
                            triggerClass={iconButton}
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
                              <label
                                htmlFor={`groupe-sel-${e.id}`}
                                className="mb-1 block text-xs font-medium text-muted"
                              >
                                Groupe pour {e.name}
                              </label>
                              <Select
                                id={`groupe-sel-${e.id}`}
                                name="groupId"
                                className="h-10 w-full text-sm"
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
                          </AdminDialog>
                        )}
                        <ActionForm
                          action={setEstablishmentStyleAction}
                          hidden={{ establishmentId: e.id }}
                          submit="OK"
                          pending="…"
                          buttonClass={iconButton}
                          className="flex max-w-full items-center gap-1.5 space-y-0"
                        >
                          <label htmlFor={`style-${e.id}`} className="sr-only">
                            Type de restaurant de {e.name}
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
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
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
                      À faire à la demande du restaurant. Un module retiré est masqué, ses données restent et reviennent
                      si vous le remettez. Le changement est écrit à son journal.
                    </p>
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
                className="mt-1 inline-flex min-h-6 items-center text-sm font-medium text-accent hover:underline pointer-coarse:min-h-11"
              >
                {pluriel(num(usage.requests.total), "demande envoyée", "demandes envoyées")}
                {usage.requests.waiting ? `, ${usage.requests.waiting} à traiter` : ""}
              </Link>
            )}
          </Card>
          <Card>
            <CardTitle hint={pluriel(c.members.length, "compte")}>Comptes</CardTitle>
            <ul className="divide-y divide-border text-sm" data-comptes>
              {c.members.map((m) => (
                <li key={m.userId} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium">{m.displayName}</span>
                      <span className="text-xs text-muted">{ROLE_LABEL[m.role as Role] ?? m.role}</span>
                      {m.disabled && <Badge tone="neutral">Désactivé</Badge>}
                      {m.platformAdmin && <Badge tone="info">Admin ALTAIR</Badge>}
                    </span>
                    <span className="block truncate text-xs text-muted">{m.email}</span>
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
                </li>
              ))}
            </ul>
          </Card>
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
        </div>
        <aside aria-label="Contact et gestes sensibles" className="grid gap-6">
          <div className="hidden lg:block">{contact}</div>
          {billing && <BillingCard billing={billing} organizationId={c.id} />}
          <Card data-gestes-sensibles>
            <CardTitle
              hint={protectedOrg ? "Compte protégé : ni suspension ni suppression." : "Code de l'application demandé"}
            >
              Gestes sensibles
            </CardTitle>
            <div className="grid gap-2">
              {c.suspendedAt && c.eraseOn && !c.closureByClient ? (
                <p className="text-sm text-muted">Pour le réactiver, annulez d&apos;abord la suppression.</p>
              ) : c.suspendedAt ? (
                <ActionForm
                  action={reactivateOrganizationAction}
                  hidden={{ organizationId: c.id }}
                  submit="Réactiver"
                  pending="…"
                  confirm={
                    c.eraseOn
                      ? `Réactiver « ${c.name} » ? Il a demandé la fermeture de son compte : il sera quand même effacé le ${dateFr(c.eraseOn)}, sauf si vous annulez aussi cette fermeture.`
                      : `Réactiver « ${c.name} » ?`
                  }
                  buttonClass={sideButton}
                />
              ) : (
                !protectedOrg && (
                  <AdminDialog
                    id="suspendre"
                    title={`Suspendre « ${c.name} »`}
                    triggerClass={sideButton}
                    trigger={
                      <>
                        <Ban className="h-4 w-4" aria-hidden />
                        Suspendre
                      </>
                    }
                  >
                    <ActionForm
                      action={suspendOrganizationAction}
                      hidden={{ organizationId: c.id }}
                      submit="Suspendre"
                      pending="…"
                      buttonClass="inline-flex h-10 w-full items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 disabled:opacity-50"
                    >
                      <p className="text-muted">
                        Plus personne ne pourra s&apos;y connecter. Rien n&apos;est supprimé.
                      </p>
                      <label htmlFor="pf-suspend-reason" className="mb-1 block text-xs font-medium text-muted">
                        Motif (facultatif, écrit au journal et dans l&apos;e-mail)
                      </label>
                      <Input id="pf-suspend-reason" name="reason" maxLength={300} className="h-10 w-full text-sm" />
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="notify" value="1" defaultChecked className="h-4 w-4" />
                        Prévenir le propriétaire par e-mail
                      </label>
                      <AdminCodeField id="pf-suspend-code" />
                    </ActionForm>
                  </AdminDialog>
                )
              )}
              {c.eraseOn && (
                <ActionForm
                  action={cancelClientDeletionAction}
                  hidden={{ organizationId: c.id }}
                  submit={c.closureByClient ? "Annuler la fermeture demandée" : "Annuler la suppression"}
                  pending="…"
                  confirm={
                    c.closureByClient
                      ? `« ${c.name} » a demandé lui-même la fermeture de son compte. L'annuler seulement s'il vous l'a demandé : son compte et ses données seront gardés.`
                      : `Annuler la suppression de « ${c.name} » ? Rien n'a été effacé.`
                  }
                  buttonClass={sideButton}
                />
              )}
              {!protectedOrg && (
                <Link
                  href={`/plateforme/${c.id}/supprimer`}
                  className={`${sideButton} border-danger/30 text-danger hover:bg-danger/8`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  {c.eraseOn ? "Supprimer définitivement maintenant" : "Supprimer le client"}
                </Link>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}

const sideButton =
  "inline-flex h-10 w-full items-center justify-center gap-2 rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong disabled:opacity-50";
