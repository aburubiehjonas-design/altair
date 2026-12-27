import { deLieu, deNom } from "@/lib/format/lieu";
import type { Metadata } from "next";
import { pluriel } from "@/lib/format/pluriel";
import Link from "next/link";
import { adresseEnLigne } from "@/lib/format/adresse";
import { Building2, Plus, Store } from "lucide-react";
import { currentBilling, requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCompanies, listEstablishments } from "@/lib/services/account/structure";
import { coversCompany } from "@/lib/services/core/scope";
import { employerOf } from "@/lib/services/team/hr-documents";
import { contractMentionsMissing } from "@/lib/team/documents";
import { MENTION_SIRET, mentionsHref } from "@/lib/team/contract-mentions";
import { Alert, Badge, PageHeader } from "@/components/ui/primitives";
import { LongList } from "@/components/ui/long-list";
import { SettingsDisclosure, SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";
import {
  CompanyEditForm,
  CompanyFiscalForm,
  CompanyForm,
  DeleteHoldingButton,
  EstablishmentForm,
  HoldingForm,
} from "./forms";
import { ESTABLISHMENT_KIND_LABEL } from "@/lib/compliance/rules";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";

export const metadata: Metadata = { title: "Mes restaurants" };

const FICHE_PARTS = [
  { label: "Identité", query: "" },
  { label: "Employeur", query: "?onglet=employeur" },
  { label: "Signature", query: "?onglet=signature" },
] as const;

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("structure.view");
  const billing = await currentBilling();
  const deleted = (await searchParams).supprime;
  const [{ companies, holdings }, ests] = await Promise.all([listCompanies(s.ctx), listEstablishments(s.ctx)]);
  const canManage = hasPermission(s.ctx, "structure.manage");
  const canTeam = canManage && hasPermission(s.ctx, "team.manage");
  const wholeGroup = canManage && s.ctx.establishmentIds === null;
  // Suppression (ADR-133, structure-deletion-rights.ts) : propriétaire avec accès complet, ou super-administrateur de la plateforme dans une organisation de test.
  // Depuis la v0.156, la dernière société et le dernier établissement peuvent aussi être supprimés (le compte reste, sans établissement) ;
  // l'écran de confirmation le signale.
  const [mayDelete, mayDeleteHolding] = await Promise.all([canDeleteStructure(s.ctx), canDeleteHolding(s.ctx)]);
  // Une société se modifie quand on gère tous ses établissements (C13-022) ; sinon sa ligne reste en lecture.
  const canFiscal = hasPermission(s.ctx, "compliance.manage");
  const covered =
    canManage || canFiscal
      ? (await Promise.all(companies.map(async (c) => ((await coversCompany(s.ctx, c.id)) ? c.id : "")))).filter(
          Boolean,
        )
      : [];
  const editable = new Set(canManage ? covered : []);
  // Exercice et impôt : aussi pour la direction, qui ne change pas l'identité de la société. Société sans restaurant : rien à calculer.
  const withEst = new Set(ests.map((x) => x.e.companyId));
  const fiscal = new Set(canFiscal ? covered.filter((id) => withEst.has(id)) : []);
  const name = new Map(companies.map((c) => [c.id, c.legalName]));
  // v0.298 : mentions employeur réclamées par les contrats, par établissement (lien direct pour les compléter).
  // Calculées sur les fiches déjà lues : une requête par restaurant ralentissait la page d'un grand groupe (C07-020).
  const companyOf = new Map(companies.map((c) => [c.id, c]));
  const contractNeeds = new Map(
    canTeam
      ? ests.flatMap(({ e }) => {
          const company = companyOf.get(e.companyId);
          return company ? [[e.id, contractMentionsMissing(employerOf(e, company))] as const] : [];
        })
      : [],
  );
  return (
    <SettingsPage>
      {/* Refonte du 20/12/2026 : une colonne de réglages (comme Mon compte), une ligne par restaurant et par société ;
          les fiches s'ouvrent sur leur page ou sur place. Audit Réglages lot 2 (RG-10, RG-11) inchangé. */}
      <PageHeader title="Mes restaurants" />
      {deleted === "1" && <Alert tone="success" title="Établissement supprimé, avec toutes ses données." />}
      {deleted === "societe" && (
        <Alert tone="success" title="Société supprimée, avec ses établissements et toutes leurs données." />
      )}
      {ests.length === 0 && canManage && (
        <div data-no-establishment>
          <Alert tone="info" title="Votre compte n'a aucun établissement.">
            {companies.length
              ? "Créez un établissement ci-dessous : les modules d'ALTAIR s'ouvriront aussitôt."
              : "Créez votre société, puis votre établissement : les modules d'ALTAIR s'ouvriront aussitôt."}
          </Alert>
        </div>
      )}
      <SettingsGroup title="Restaurants" icon={Store} tone="reglages" data-establishments>
        {ests.length === 0 && (
          <p className="px-4 py-4 text-sm text-muted">
            {/* Sans société, le formulaire ne pouvait rien créer : on dit par où commencer (C07-164). */}
            {canManage && !companies.length ? "Créez d'abord votre société, juste en dessous." : "Aucun établissement"}
          </p>
        )}
        <LongList
          placeholder="Chercher un restaurant"
          empty="Aucun restaurant ne correspond."
          filterClassName="p-3"
          rows={ests.map(({ e, companyName }) => {
            const needs = contractNeeds.get(e.id) ?? [];
            const address = adresseEnLigne(e) || "Adresse non renseignée";
            // Une information absente se dit une seule fois : dans la phrase des contrats si elle la réclame, sinon ici.
            const ids = [
              e.siret ? `SIRET ${e.siret}` : needs.includes(MENTION_SIRET) ? "" : "SIRET non renseigné",
              e.apeCode ? `APE ${e.apeCode}` : "APE non renseigné",
              e.idcc ? `IDCC ${e.idcc}` : "convention non renseignée",
            ]
              .filter(Boolean)
              .join(" · ");
            const where = (
              <>
                <span className="block sm:truncate">
                  {address} · {companyName} ·{" "}
                  {ESTABLISHMENT_KIND_LABEL[e.kind as keyof typeof ESTABLISHMENT_KIND_LABEL] ?? e.kind}
                </span>
                {ids && <span className="num block whitespace-normal">{ids}</span>}
                {needs.length > 0 && (
                  <span className="block whitespace-normal text-wait-deep">
                    {/* Audit design D-16 (v0.755) : au téléphone, une ligne ; la liste complète reste sur la fiche du
                      restaurant (un toucher) et sur ordinateur. */}
                    <span className="sm:hidden">Contrats : {pluriel(needs.length, "information")} à compléter</span>
                    <span className="max-sm:hidden">Pour remplir les contrats, il manque : {needs.join(", ")}.</span>
                  </span>
                )}
              </>
            );
            const value = needs.length ? (
              <span className="inline-flex items-center gap-1.5 text-wait-deep" data-contract-needs={e.name}>
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-wait" />À compléter
              </span>
            ) : null;
            const node = canManage ? (
              <div>
                <SettingsLink
                  href={needs.length ? mentionsHref(e.id, needs) : `/administration/etablissements/${e.id}`}
                  icon={Store}
                  tone="reglages"
                  label={e.name}
                  hint={where}
                  value={value}
                  data-edit-establishment={e.name}
                />
                {/* Audit 360° C07-001 : chaque partie de la fiche à un toucher (avant : ouvrir la fiche, puis l'onglet). */}
                {canTeam && (
                  <nav
                    aria-label={`Fiche ${deLieu(e.name)}`}
                    className="flex flex-wrap gap-x-4 pb-2 pl-14 pr-4"
                    data-fiche-links
                  >
                    {FICHE_PARTS.map((p) => (
                      <Link
                        key={p.label}
                        href={`/administration/etablissements/${e.id}${p.query}`}
                        className="inline-flex min-h-8 items-center text-meta font-semibold text-accent no-underline hover:underline pointer-coarse:min-h-11"
                      >
                        {p.label}
                      </Link>
                    ))}
                  </nav>
                )}
              </div>
            ) : (
              <div className="flex min-h-[52px] items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium text-fg">{e.name}</span>
                  <span className="block text-meta text-muted">{where}</span>
                </span>
              </div>
            );
            return { id: e.id, search: `${e.name} ${e.city ?? ""} ${e.siret ?? ""} ${companyName}`, node };
          })}
        />
        {canManage && companies.length > 0 && (
          <SettingsDisclosure
            icon={Plus}
            tone="reglages"
            label="Nouvel établissement"
            open={!ests.length || undefined}
            data-add="establishment"
          >
            <EstablishmentForm companies={companies} billed={!!billing && billing.kind !== "gratuit"} />
          </SettingsDisclosure>
        )}
      </SettingsGroup>
      <SettingsGroup
        title="Sociétés"
        icon={Building2}
        tone="reglages"
        hint={
          canManage && !mayDelete
            ? `Suppression réservée au propriétaire du compte.${mayDeleteHolding ? " Vous pouvez retirer une participation." : ""}`
            : undefined
        }
      >
        {companies.length === 0 && <p className="px-4 py-4 text-sm text-muted">Aucune société</p>}
        <LongList
          placeholder="Chercher une société"
          empty="Aucune société ne correspond."
          filterClassName="p-3"
          rows={companies.map((c) => {
            const search = `${c.legalName} ${c.siren ?? ""}`;
            const owns = holdings.filter((h) => h.parentCompanyId === c.id);
            const label = (
              <span className="flex items-center gap-2">
                {c.legalName}
                {c.isHolding && <Badge tone="accent">Holding</Badge>}
              </span>
            );
            const hint = [c.legalForm, c.siren ? `SIREN ${c.siren}` : "SIREN non renseigné"]
              .filter(Boolean)
              .join(" · ");
            const parts = owns.map((h) => {
              const pct = h.ownershipPct.replace(/\.?0+$/, "").replace(".", ",");
              return (
                <div key={h.id} className="text-meta text-muted">
                  détient <span className="num">{pct} %</span> {deNom(name.get(h.childCompanyId) ?? "—")}
                  {mayDeleteHolding && (
                    <DeleteHoldingButton
                      id={h.id}
                      label={`${c.legalName} détient ${pct} % ${deNom(name.get(h.childCompanyId) ?? "—")}`}
                    />
                  )}
                </div>
              );
            });
            const fiscalForm = fiscal.has(c.id) && <CompanyFiscalForm companyId={c.id} settings={c.calendarSettings} />;
            if (!editable.has(c.id) && fiscalForm)
              return {
                id: c.id,
                search,
                node: (
                  <SettingsDisclosure label={label} hint={hint}>
                    {parts.length > 0 && <div className="mb-4 space-y-1">{parts}</div>}
                    {fiscalForm}
                  </SettingsDisclosure>
                ),
              };
            if (!editable.has(c.id))
              return {
                id: c.id,
                search,
                node: (
                  <div className="px-4 py-2.5">
                    <span className="block text-body font-medium text-fg">{label}</span>
                    <span className="block text-meta text-muted">{hint}</span>
                    {parts}
                  </div>
                ),
              };
            return {
              id: c.id,
              search,
              node: (
                <SettingsDisclosure label={label} hint={hint} data-company-edit-toggle={c.legalName}>
                  {parts.length > 0 && <div className="mb-4 space-y-1">{parts}</div>}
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
                      isHolding: c.isHolding,
                    }}
                  />
                  {fiscalForm && <div className="mt-4 border-t border-border pt-4">{fiscalForm}</div>}
                  {/* RG-10 : suppression à part, en bas de la fiche de la société. */}
                  {mayDelete && (
                    <div className="mt-4 border-t border-border pt-3" data-danger-zone>
                      <p className="mb-1 text-meta text-muted">
                        Supprimer la société efface aussi ses établissements et toutes leurs données.
                      </p>
                      <Link
                        href={`/administration/societes/${c.id}/supprimer`}
                        className="inline-flex items-center text-meta font-semibold text-danger hover:underline pointer-coarse:min-h-11"
                        data-delete-company={c.legalName}
                      >
                        Supprimer cette société…
                      </Link>
                    </div>
                  )}
                </SettingsDisclosure>
              ),
            };
          })}
        />
        {/* RG-01 et C07-002 : sociétés et participations concernent tout le groupe, réservées à l'accès à tous les restaurants. */}
        {wholeGroup && (
          <SettingsDisclosure
            icon={Plus}
            tone="reglages"
            label="Nouvelle société"
            open={!companies.length || undefined}
            data-add="company"
          >
            <CompanyForm />
          </SettingsDisclosure>
        )}
        {/* Une participation relie deux sociétés : la ligne ne servait à rien avant la deuxième. */}
        {wholeGroup && companies.length > 1 && (
          <SettingsDisclosure
            icon={Plus}
            tone="reglages"
            label="Nouvelle participation"
            hint="Une holding et ses filiales"
            data-add="holding"
          >
            <HoldingForm companies={companies} />
          </SettingsDisclosure>
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}
