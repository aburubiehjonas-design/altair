import type { Metadata } from "next";
import { Building2, CalendarOff, Columns2, Plus, Store } from "lucide-react";
import { currentBilling, requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listCompanies, listEstablishments } from "@/lib/services/account/structure";
import { coversCompany } from "@/lib/services/core/scope";
import { employerOf } from "@/lib/services/team/hr-documents";
import { contractsOffered, pathHidden, viewOf } from "@/lib/modules/packs";
import { contractMentionsMissing } from "@/lib/team/documents";
import { Alert, PageHeader } from "@/components/ui/primitives";
import { LongList } from "@/components/ui/long-list";
import { SettingsDisclosure, SettingsGroup, SettingsLink, SettingsPage } from "@/components/ui/settings-list";
import { CompanyForm, EstablishmentForm, HoldingForm } from "./forms";
import { canDeleteHolding, canDeleteStructure } from "@/lib/services/account/structure-deletion-rights";
import { companyRow } from "./company-row";
import { establishmentRow } from "./establishment-row";

export const metadata: Metadata = { title: "Mes restaurants" };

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
  // Sans RH & Planning, aucun contrat ne les réclame (C07-180).
  const contractNeeds = new Map(
    canTeam && contractsOffered(viewOf(s.org))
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
        {/* Avant la liste : avec dix restaurants, elle fait plusieurs écrans de téléphone. */}
        {ests.length > 0 && hasPermission(s.ctx, "haccp.manage") && (
          <SettingsLink
            href={pathHidden("/haccp/heures", viewOf(s.org)) ? "/administration/jours" : "/haccp/heures"}
            icon={CalendarOff}
            tone="reglages"
            label="Jours de fermeture"
            hint="Jours de repos et congés"
          />
        )}
        {ests.length > 1 && (
          <SettingsLink
            href="/administration/comparer"
            icon={Columns2}
            tone="reglages"
            label="Comparer deux restaurants"
            hint="Ce qui est réglé autrement"
          />
        )}
        <LongList
          placeholder="Chercher un restaurant"
          empty="Aucun restaurant ne correspond."
          filterClassName="p-3"
          rows={ests.map((x) => establishmentRow({ ...x, needs: contractNeeds.get(x.e.id) ?? [], canManage, canTeam }))}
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
          rows={companies.map((c) =>
            companyRow({
              c,
              owns: holdings.filter((h) => h.parentCompanyId === c.id),
              name,
              editable: editable.has(c.id),
              fiscal: fiscal.has(c.id),
              mayDelete,
              mayDeleteHolding,
            }),
          )}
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
