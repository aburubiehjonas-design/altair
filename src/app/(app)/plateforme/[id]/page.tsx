import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, LogIn, Pencil, Trash2 } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { PACK_LABEL, isPackCode } from "@/lib/modules/packs";
import { PlatformActionError, platformAccess } from "@/lib/services/platform/platform";
import { getPlatformClient } from "@/lib/services/platform/platform-admin";
import { listOrganizationSuppliers } from "@/lib/services/platform/platform-catalog";
import { SuppliersCard } from "./suppliers-card";
import { CustomerRefsCard } from "./customer-refs-card";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { listCustomerRefs } from "@/lib/services/purchasing/supplier-customer-refs";
import { ActionForm } from "@/components/ui/action-form";
import { Badge, Card, CardTitle, Input, Select, tableClass } from "@/components/ui/primitives";
import { RESTAURANT_STYLES } from "@/lib/etablissement/style";
import {
  reactivateOrganizationAction,
  renameClientAction,
  setEstablishmentStyleAction,
  startAssistanceAction,
  suspendOrganizationAction,
} from "../actions";
import { dateFr, dateTimeFr, iconButton } from "../tabs";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Client · Administration ALTAIR" };
export const dynamic = "force-dynamic";

/** Fiche d'un client : actions (se connecter, suspendre, supprimer), établissements et comptes. */
export default async function PlatformClientPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage();
  const access = await platformAccess(s.user.id);
  if (!access) notFound();
  const { id } = await params;
  const c = await getPlatformClient(s.user.id, id).catch((e) => {
    if (e instanceof PlatformActionError) notFound();
    throw e;
  });
  // Fournisseurs attribués (v0.231) : réservé au super-administrateur (service relu en base).
  // Base Achats retirée (v0.336) : ni attribution de fournisseurs ni numéros client ici, le restaurant les gère lui-même.
  const base = access.admin && BASE_ACHATS_ACTIVE ? await listOrganizationSuppliers(s.user.id, id) : null;
  // Numéros client par établissement (v0.296) : super-administrateur, comptes Achats.
  const refs =
    access.admin && BASE_ACHATS_ACTIVE && c.modulePacks.includes("achats")
      ? await listCustomerRefs(s.user.id, id)
      : null;
  const protectedOrg = c.isTest || c.members.some((m) => m.platformAdmin);
  // Membre d'un pôle : seulement « Se connecter » (ni renommer, ni suspendre, ni supprimer).
  const admin = access.admin;
  const companyName = new Map(c.companies.map((x) => [x.id, x.legalName]));
  return (
    <>
      <Link href="/plateforme" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Clients
      </Link>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-h2 font-bold leading-tight tracking-[-0.025em] text-fg sm:text-3xl">{c.name}</h1>
            {admin && (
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
            )}
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm text-muted">
            {c.suspendedAt ? <Badge tone="danger">Suspendu</Badge> : <Badge tone="success">Actif</Badge>}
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
              pending="Connexion…"
              submit={
                <>
                  <LogIn className="h-4 w-4" aria-hidden />
                  Se connecter
                </>
              }
              buttonClass="inline-flex h-10 items-center gap-2 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
            />
          )}
          {!admin ? null : c.suspendedAt ? (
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
              <ActionForm
                action={suspendOrganizationAction}
                hidden={{ organizationId: c.id }}
                submit="Suspendre"
                pending="…"
                confirm={`Suspendre « ${c.name} » ? Plus personne ne pourra s'y connecter. Rien n'est supprimé.`}
                buttonClass="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold hover:border-border-strong"
              />
            )
          )}
          {admin && !protectedOrg && (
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
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardTitle
            hint={`${pluriel(c.companies.length, "société")}${admin ? " · le type de restaurant choisit les fonds d'affiche reçus" : ""}`}
          >
            Établissements
          </CardTitle>
          {c.establishments.length === 0 ? (
            <p className="text-sm text-muted">Aucun établissement.</p>
          ) : (
            <ul className="divide-y divide-border text-sm" data-etablissements>
              {c.establishments.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="font-medium">{e.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {[e.city, companyName.get(e.companyId)].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  {admin ? (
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
                  ) : e.restaurantStyle ? (
                    <Badge tone="neutral">
                      {RESTAURANT_STYLES[e.restaurantStyle as keyof typeof RESTAURANT_STYLES] ?? e.restaurantStyle}
                    </Badge>
                  ) : null}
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
