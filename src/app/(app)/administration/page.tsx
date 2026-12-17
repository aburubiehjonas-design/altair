import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCompanies, listEstablishments } from "@/lib/services/account/structure";
import { getEmployer } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { CompanyEditForm, CompanyForm, DeleteHoldingButton, EstablishmentForm, HoldingForm } from "./forms";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { listMembers } from "@/lib/services/account/members";
import { MembersCard } from "./members";
import { normalizePacks } from "@/lib/modules/packs";
import { getSecurityStatus } from "@/lib/services/account/account";
import { LoginForm, PasswordForm } from "../profil/forms";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Administration" };

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("structure.view");
  const deleted = (await searchParams).supprime;
  const [{ companies, holdings }, ests] = await Promise.all([listCompanies(s.ctx), listEstablishments(s.ctx)]);
  const canManage = hasPermission(s.ctx, "structure.manage");
  // Suppression (ADR-133, structure-deletion-rights.ts) : propriétaire avec accès complet, ou super-administrateur de la plateforme dans une organisation de test.
  // Depuis la v0.156, la dernière société et le dernier établissement peuvent aussi être supprimés (le compte reste, sans établissement) ;
  // l'écran de confirmation le signale.
  const [mayDelete, mayDeleteHolding] = await Promise.all([canDeleteStructure(s.ctx), canDeleteHolding(s.ctx)]);
  const name = new Map(companies.map((c) => [c.id, c.legalName]));
  // v0.298 : mentions employeur réclamées par les contrats, par établissement (lien direct pour les compléter).
  const contractNeeds = new Map(
    canManage && hasPermission(s.ctx, "team.manage")
      ? await Promise.all(
          ests.map(
            async ({ e }) =>
              [
                e.id,
                await getEmployer(s.ctx, e.id)
                  .then((x) => contractMentionsMissing(x.employer))
                  .catch(() => [] as string[]),
              ] as const,
          ),
        )
      : [],
  );
  const members = hasPermission(s.ctx, "members.manage") ? await listMembers(s.ctx) : null;
  const canAudit = hasPermission(s.ctx, "audit.view");
  // v0.303 : « Mon compte » ici aussi (Mon profil n'est plus dans le menu) : e-mail, nom d'utilisateur et mot de passe de connexion.
  const me = await getSecurityStatus(s.user.id);
  return (
    <>
      <PageHeader
        eyebrow={s.org.name}
        title="Structure et administration"
        description="Vos sociétés, vos restaurants et les personnes qui y ont accès."
        actions={
          canAudit ? (
            <Link href="/administration/journal" className={buttonClass("secondary", "sm")} data-audit-journal-link>
              Journal d&apos;audit
            </Link>
          ) : undefined
        }
      />
      {deleted === "1" && (
        <div className="mb-6">
          <Alert tone="success" title="Établissement supprimé, avec toutes ses données." />
        </div>
      )}
      {deleted === "societe" && (
        <div className="mb-6">
          <Alert tone="success" title="Société supprimée, avec ses établissements et toutes leurs données." />
        </div>
      )}
      {ests.length === 0 && canManage && (
        <div className="mb-6" data-no-establishment>
          <Alert tone="info" title="Votre compte n'a plus aucun établissement.">
            Créez une société (si besoin) puis un établissement ci-dessous : les modules d&apos;ALTAIR se rouvriront dès
            qu&apos;il existera.
          </Alert>
        </div>
      )}
      {/* Sommaire (audit UX lot 2c, UX-08) : chaque réglage à 2 clics ; « Mon compte » passe en bas (il est aussi dans le menu de la pastille). */}
      <nav
        aria-label="Sommaire de l'administration"
        className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        data-admin-summary
      >
        {[
          {
            href: "#societes",
            label: "Sociétés et participations",
            hint: `${companies.length} société${companies.length > 1 ? "s" : ""}`,
          },
          {
            href: "#etablissements",
            label: "Établissements",
            hint: `${ests.length} établissement${ests.length > 1 ? "s" : ""}`,
          },
          ...(members
            ? [
                {
                  href: "#membres",
                  label: "Membres et accès",
                  hint: `${members.length} membre${members.length > 1 ? "s" : ""}`,
                },
              ]
            : []),
          ...(canAudit
            ? [{ href: "/administration/journal", label: "Journal d'audit", hint: "Qui a fait quoi, et quand" }]
            : []),
          ...(mayDelete
            ? [{ href: "#mes-donnees", label: "Mes données", hint: "Tout télécharger, fermer le compte" }]
            : []),
          { href: "#mon-compte", label: "Mon compte", hint: "E-mail, identifiant, mot de passe" },
        ].map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="flex min-h-16 flex-col justify-center rounded-[var(--radius-card)] border border-border bg-surface px-4 py-3 shadow-xs hover:border-border-strong"
          >
            <span className="text-body font-semibold text-fg">{t.label}</span>
            <span className="text-meta text-muted">{t.hint}</span>
          </Link>
        ))}
      </nav>
      {/* Deux colonnes indépendantes : chaque carte suit directement celle du dessus, sans vide (05/12). */}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card id="societes" className="scroll-mt-24">
            <CardTitle hint={`${pluriel(companies.length, "société")}`}>Sociétés et participations</CardTitle>
            {canManage && !mayDelete && (
              <p className="mb-2 text-xs text-muted">
                Seul le propriétaire du compte (avec accès à tous les établissements) peut supprimer une société ou un
                établissement.{mayDeleteHolding ? " Vous pouvez retirer une participation." : ""}
              </p>
            )}
            {companies.length === 0 ? (
              <EmptyState title="Aucune société" />
            ) : (
              <ul className="space-y-3">
                {companies.map((c) => (
                  <li key={c.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-fg">{c.legalName}</span>
                      {c.legalForm && <span className="text-xs text-muted">{c.legalForm}</span>}
                      {c.isHolding && <Badge tone="accent">Holding</Badge>}
                    </div>
                    <p className="text-xs text-muted">
                      SIREN {c.siren ?? "non renseigné"} · TVA {c.vatNumber ?? "non renseignée"}
                      {c.hrSettings?.representativeName
                        ? ` · ${c.hrSettings.representativeName}${c.hrSettings.representativeTitle ? `, ${c.hrSettings.representativeTitle}` : ""}`
                        : ""}
                    </p>
                    {c.hrSettings?.registeredAddress && (
                      <p className="text-xs text-muted">Siège : {c.hrSettings.registeredAddress}</p>
                    )}
                    {holdings
                      .filter((h) => h.parentCompanyId === c.id)
                      .map((h) => {
                        const pct = h.ownershipPct.replace(/\.?0+$/, "").replace(".", ",");
                        return (
                          <div key={h.id} className="mt-1 text-xs">
                            ↳ détient <span className="num">{pct} %</span> de {name.get(h.childCompanyId)}
                            {mayDeleteHolding && (
                              <DeleteHoldingButton
                                id={h.id}
                                label={`${c.legalName} détient ${pct} % de ${name.get(h.childCompanyId) ?? "—"}`}
                              />
                            )}
                          </div>
                        );
                      })}
                    {canManage && (
                      <details className="mt-3" data-company-edit-toggle={c.legalName}>
                        <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">
                          Modifier la société
                        </summary>
                        <div className="mt-3">
                          <CompanyEditForm
                            company={{
                              id: c.id,
                              legalName: c.legalName,
                              legalForm: c.legalForm,
                              siren: c.siren,
                              vatNumber: c.vatNumber,
                              representativeName: c.hrSettings?.representativeName ?? null,
                              representativeTitle: c.hrSettings?.representativeTitle ?? null,
                              registeredAddress: c.hrSettings?.registeredAddress ?? null,
                            }}
                          />
                        </div>
                      </details>
                    )}
                    {mayDelete && (
                      <Link
                        href={`/administration/societes/${c.id}/supprimer`}
                        className="mt-3 inline-flex h-8 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
                        data-delete-company={c.legalName}
                      >
                        Supprimer cette société…
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {canManage && (
            <Card>
              <CardTitle>Nouvelle société</CardTitle>
              <CompanyForm />
            </Card>
          )}
          {/* RG-01 : les participations concernent tout le groupe, réservées à l'accès à tous les établissements. */}
          {canManage && s.ctx.establishmentIds === null && (
            <Card>
              <CardTitle hint="Ex. une holding et ses filiales">Nouvelle participation</CardTitle>
              <HoldingForm companies={companies} />
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <Card id="etablissements" className="scroll-mt-24">
            <CardTitle hint={`${pluriel(ests.length, "établissement accessible")}`}>Établissements</CardTitle>
            {canManage && (
              <p className="mb-2 text-xs text-muted">
                Vous pouvez gérer plusieurs restaurants dans le même compte : ajoutez-en un avec « Nouvel établissement
                » ci-dessous.
              </p>
            )}
            {ests.length === 0 ? (
              <EmptyState title="Aucun établissement" />
            ) : (
              <ul className="space-y-3">
                {ests.map(({ e, companyName }) => (
                  <li key={e.id} className="rounded-xl border border-border bg-surface-2/60 p-4">
                    <p className="font-semibold text-fg">
                      {e.name} <span className="text-xs font-normal capitalize text-muted">· {e.kind}</span>
                    </p>
                    <p className="text-xs text-muted">
                      {[e.addressLine, e.postalCode, e.city].filter(Boolean).join(", ") || "Adresse non renseignée"} ·{" "}
                      {companyName}
                    </p>
                    <p className="text-xs text-muted">
                      SIRET {e.siret ?? "non renseigné"} · APE {e.apeCode ?? "non renseigné"} ·{" "}
                      {e.idcc ? `IDCC ${e.idcc}` : "convention non renseignée"}
                    </p>
                    {(contractNeeds.get(e.id)?.length ?? 0) > 0 && (
                      <p
                        className="mt-2 rounded-btn border border-wait-line bg-wait-soft px-3 py-2 text-xs text-wait-deep"
                        data-contract-needs={e.name}
                      >
                        Pour remplir les contrats, il manque : {contractNeeds.get(e.id)!.join(", ")}.{" "}
                        <Link
                          href={`/administration/etablissements/${e.id}#mentions-employeur`}
                          className="font-semibold underline"
                        >
                          Compléter
                        </Link>
                      </p>
                    )}
                    {canManage && (
                      <Link
                        href={`/administration/etablissements/${e.id}`}
                        className="mr-2 mt-3 inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg no-underline shadow-xs hover:border-border-strong hover:bg-surface-2"
                        data-edit-establishment={e.name}
                      >
                        Modifier la fiche
                      </Link>
                    )}
                    {mayDelete && (
                      <Link
                        href={`/administration/etablissements/${e.id}/supprimer`}
                        className="mt-3 inline-flex h-8 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
                        data-delete-establishment={e.name}
                      >
                        Supprimer cet établissement…
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {canManage && (
            <Card>
              <CardTitle>Nouvel établissement</CardTitle>
              <EstablishmentForm companies={companies} />
            </Card>
          )}
        </div>
        {members && (
          <Card id="membres" className="scroll-mt-24 xl:col-span-2" data-members>
            <CardTitle hint="Rôle et établissements de chacun. Les droits changent dès la prochaine connexion.">
              Membres ({members.length})
            </CardTitle>
            <MembersCard
              members={members}
              packs={normalizePacks(s.org.modulePacks)}
              ests={ests.map(({ e }) => ({ id: e.id, name: e.name }))}
              isOwner={s.ctx.role === "owner"}
              restricted={s.ctx.establishmentIds !== null}
            />
          </Card>
        )}
        {/* AUTONOMIE-001 / 004 (v0.416) : tout télécharger, et fermer son compte seul. Propriétaire avec accès complet. */}
        {mayDelete && (
          <Card id="mes-donnees" className="scroll-mt-24 xl:col-span-2" data-my-data>
            <CardTitle hint="Toutes vos données, photos et documents compris">Mes données</CardTitle>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href="/administration/donnees/export"
                download
                className={buttonClass("secondary", "sm")}
                data-export-all
              >
                Tout télécharger (ZIP)
              </a>
              <Link
                href="/administration/donnees/conservation"
                className={buttonClass("secondary", "sm")}
                data-retention-link
              >
                Durées de conservation
              </Link>
              {s.ctx.role === "owner" && !s.org.isTest && (
                <Link
                  href="/administration/fermer"
                  className="inline-flex h-8 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
                  data-close-account
                >
                  {s.org.closureRequestedAt ? "Fermeture prévue…" : "Fermer mon compte…"}
                </Link>
              )}
            </div>
          </Card>
        )}
      </div>
      <Card id="mon-compte" className="mt-6 scroll-mt-24" data-my-account>
        <CardTitle hint={s.user.platformAdmin ? "Compte administrateur ALTAIR" : "Votre propre compte"}>
          Mon compte
        </CardTitle>
        <p className="mb-4 text-sm text-muted">
          Connecté en tant que <strong className="text-fg">{me.displayName}</strong> · {me.email}
          {me.username ? (
            <>
              {" "}
              · nom d&apos;utilisateur <strong className="text-fg">{me.username}</strong>
            </>
          ) : null}
        </p>
        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <p className="mb-3 text-body font-semibold text-fg">E-mail et nom d&apos;utilisateur</p>
            <LoginForm email={me.email} username={me.username} />
          </div>
          <div>
            <p className="mb-3 text-body font-semibold text-fg">Mot de passe</p>
            <PasswordForm />
          </div>
        </div>
      </Card>
    </>
  );
}
