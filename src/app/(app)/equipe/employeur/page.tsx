import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/auth/permissions";
import { requirePage } from "@/lib/auth/session";
import { ContractTramesCard } from "@/components/team/contract-trames-card";
import { employerSignatureInfo, getEmployer } from "@/lib/services/team/hr-documents";
import { coversCompany } from "@/lib/services/core/scope";
import { EmployerSignatory } from "@/components/team/employer-signatory";
import { DpaeLoginCard } from "@/components/team/dpae-login-card";
import { getDpaeLogin, getDpaeMandate } from "@/lib/services/team/dpae-login";
import { Card, CardTitle, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EmployerForm } from "./employer-form";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Mentions employeur" };

export default async function EmployerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est)
    return (
      <PageHeader
        eyebrow="RH & Planning"
        title="Mentions employeur"
        description="Créez d'abord un restaurant dans Réglages › Mes restaurants."
      />
    );
  // v0.286 (demande du porteur, 08/12) : les mentions employeur sont celles de l'établissement → Réglages › Mes restaurants.
  if (hasPermission(s.ctx, "structure.manage")) redirect(`/administration/etablissements/${est.id}?onglet=employeur`);
  const { employer, establishment } = await getEmployer(s.ctx, est.id);
  const locked = !(await coversCompany(s.ctx, establishment.companyId));
  const sig = await employerSignatureInfo(s.ctx, est.id);
  const [dpaeLogin, dpaeMandate] = await Promise.all([getDpaeLogin(s.ctx, est.id), getDpaeMandate(s.ctx, est.id)]);
  const [prenom = "", ...nom] = (employer.representativeName ?? "").trim().split(/\s+/);
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Mentions employeur"
        description="Ces informations sont reprises automatiquement dans les contrats, avenants, attestations et certificats de travail. Faites relire une fois les modèles par votre expert-comptable."
        actions={
          <LienIci
            href="/equipe"
            className="inline-flex h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Retour à l&apos;équipe
          </LienIci>
        }
      />
      {scope.establishments.length > 1 && (
        <form method="get" className="mb-4 flex items-end gap-2">
          <div>
            <label htmlFor="em-e" className="mb-1.5 block text-meta font-medium text-fg">
              Établissement
            </label>
            <Select id="em-e" name="e" defaultValue={est.id} className="h-9 text-meta">
              {scope.establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
          <SubmitOnChange />
          <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-9"}>
            Afficher
          </button>
        </form>
      )}
      <div className="grid items-start gap-6 max-xl:max-w-3xl xl:grid-cols-2">
        <Card>
          <p className="mb-4 text-sm text-muted">
            Société : <span className="text-fg">{employer.companyName}</span>
            {employer.siren ? ` · SIREN ${employer.siren}` : ""} · Établissement :{" "}
            <span className="text-fg">{employer.establishmentName}</span>
          </p>
          <EmployerForm
            key={est.id}
            establishmentId={est.id}
            locked={locked}
            values={{
              ...employer,
              addressLine: establishment.addressLine,
              postalCode: establishment.postalCode,
              city: establishment.city,
            }}
          />
        </Card>
        <div className="space-y-6">
          <Card id="signature">
            <CardTitle hint="Aussi dans Réglages › Mes restaurants">Signataire, signature, paraphe et tampon</CardTitle>
            <EmployerSignatory establishmentId={est.id} info={sig} locked={locked} />
          </Card>
          <Card id="dpae-urssaf">
            <CardTitle hint="Pour « Envoyer la DPAE » depuis la fiche d'un salarié">
              Envoi des DPAE à l&apos;URSSAF
            </CardTitle>
            <DpaeLoginCard
              establishmentId={est.id}
              login={dpaeLogin}
              mandate={dpaeMandate}
              defaultSiret={establishment.siret}
              defaultPrenom={prenom || null}
              defaultNom={nom.join(" ") || null}
            />
          </Card>
        </div>
      </div>
      <ContractTramesCard ctx={s.ctx} establishmentId={est.id} className="mt-6 max-xl:max-w-3xl" wide />
    </>
  );
}
