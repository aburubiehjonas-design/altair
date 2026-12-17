import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCompanies, listEstablishments } from "@/lib/services/account/structure";
import { getEmployer } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { Alert, Badge, Card, CardTitle, EmptyState, PageHeader } from "@/components/ui/primitives";
import { CompanyEditForm, CompanyForm, DeleteHoldingButton, EstablishmentForm, HoldingForm } from "./forms";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Mes restaurants" };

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
  return (
    <>
      {/* Audit Réglages lot 2 (RG-10, RG-11) : Mes restaurants seulement ; membres, journal et Mon compte ont leur page dans le menu Réglages. */}
      <PageHeader
        eyebrow={s.org.name}
        title="Mes restaurants"
        description="Vos sociétés et vos restaurants : identité, adresse, mentions employeur."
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
                        {/* RG-10 : suppression à part, en bas de la fiche de la société (avant : au même niveau que Modifier). */}
                        {mayDelete && (
                          <div className="mt-4 border-t border-danger/20 pt-3" data-danger-zone>
                            <p className="mb-2 text-xs text-muted">
                              Supprimer la société efface aussi ses établissements et toutes leurs données.
                            </p>
                            <Link
                              href={`/administration/societes/${c.id}/supprimer`}
                              className="inline-flex h-8 items-center rounded-btn border border-danger/25 px-3 text-meta font-semibold text-danger hover:bg-danger/8"
                              data-delete-company={c.legalName}
                            >
                              Supprimer cette société…
                            </Link>
                          </div>
                        )}
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {canManage && (
            <AddPanel label="Nouvelle société" data="company">
              <CompanyForm />
            </AddPanel>
          )}
          {/* RG-01 : les participations concernent tout le groupe, réservées à l'accès à tous les établissements. */}
          {canManage && s.ctx.establishmentIds === null && (
            <AddPanel label="Nouvelle participation" hint="Ex. une holding et ses filiales" data="holding">
              <HoldingForm companies={companies} />
            </AddPanel>
          )}
        </div>
        <div className="space-y-6">
          <Card id="etablissements" className="scroll-mt-24">
            <CardTitle hint={`${pluriel(ests.length, "établissement accessible")}`}>Établissements</CardTitle>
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
                          href={`/administration/etablissements/${e.id}?onglet=employeur`}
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
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {canManage && (
            <AddPanel
              label="Nouvel établissement"
              hint="Plusieurs restaurants dans le même compte"
              data="establishment"
            >
              <EstablishmentForm companies={companies} />
            </AddPanel>
          )}
        </div>
      </div>
    </>
  );
}

/** Création derrière un bouton « + » (RG-10) : la page reste courte, le formulaire s'ouvre sur place. */
function AddPanel({
  label,
  hint,
  data,
  children,
}: {
  label: string;
  hint?: string;
  data: string;
  children: React.ReactNode;
}) {
  return (
    <details
      className="rounded-[var(--radius-card)] border border-dashed border-border-strong bg-surface p-4 sm:p-5"
      data-add={data}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 text-body font-semibold text-accent [&::-webkit-details-marker]:hidden">
        <Plus aria-hidden className="h-4 w-4" />
        {label}
        {hint && <span className="text-meta font-normal text-muted">{hint}</span>}
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}
