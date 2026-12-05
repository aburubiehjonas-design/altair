import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { employerSignatureInfo, getEmployer } from "@/lib/services/hr-documents";
import { ActionForm } from "@/components/ui/action-form";
import { SignaturePad } from "@/components/ui/signature-pad";
import { deleteEmployerSignatureAction, saveEmployerSignatureAction } from "./actions";
import { Card, CardTitle, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EmployerForm } from "./employer-form";

export const metadata: Metadata = { title: "Mentions employeur" };

export default async function EmployerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <PageHeader eyebrow="ALTAIR Équipe" title="Mentions employeur" description="Créez d'abord un établissement dans Administration." />;
  const { employer, establishment } = await getEmployer(s.ctx, est.id);
  const sig = await employerSignatureInfo(s.ctx, est.id);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Mentions employeur"
        description="Ces informations sont reprises automatiquement dans les contrats, avenants, attestations et certificats de travail. Faites relire une fois les modèles par votre expert-comptable."
        actions={<Link href="/equipe" className="inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Retour à l&apos;équipe</Link>} />
      {scope.establishments.length > 1 && (
        <form method="get" className="mb-4 flex items-end gap-2">
          <div><label htmlFor="em-e" className="mb-1.5 block text-[13px] font-medium text-fg/90">Établissement</label><Select id="em-e" name="e" defaultValue={est.id} className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
        </form>
      )}
      <Card className="max-w-3xl">
        <p className="mb-4 text-sm text-muted">Société : <span className="text-fg">{employer.companyName}</span>{employer.siren ? ` · SIREN ${employer.siren}` : ""} · Établissement : <span className="text-fg">{employer.establishmentName}</span></p>
        <EmployerForm key={est.id} establishmentId={est.id} values={{ ...employerFormValues(employer), internalRules: employer.internalRules === true ? "oui" : employer.internalRules === false ? "non" : null, addressLine: establishment.addressLine, postalCode: establishment.postalCode, city: establishment.city }} />
      </Card>
      <Card className="mt-6 max-w-3xl" id="signature">
        <CardTitle hint="Tracée une fois, apposée automatiquement sur tous les documents RH générés de la société">Signature de l&apos;employeur</CardTitle>
        {sig && <p className="mb-3 text-xs text-muted">Signature de {sig.signerName}, enregistrée le {sig.updatedAt.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.</p>}
        <ActionForm key={`sig-${est.id}`} action={saveEmployerSignatureAction} hidden={{ establishmentId: est.id }} submit={sig ? "Remplacer la signature" : "Enregistrer la signature"}>
          <SignaturePad name="drawing" label={`Signature de ${employer.representativeName ?? "votre représentant"}`} initial={sig?.dataUrl ?? null} />
        </ActionForm>
        {sig && <div className="mt-3"><ActionForm action={deleteEmployerSignatureAction} hidden={{ establishmentId: est.id }} submit="Supprimer la signature" confirm="Supprimer la signature de l'employeur ? Les prochains documents sortiront sans signature." className="space-y-1" buttonClass="rounded-lg border border-border bg-surface px-2.5 py-1 text-xs font-semibold text-muted shadow-xs hover:border-danger hover:text-danger" /></div>}
        <p className="mt-3 text-[11px] text-muted">Seul le représentant de l&apos;employeur doit tracer cette signature. Les documents envoyés au salarié restent signés par lui avec son code reçu par e-mail.</p>
      </Card>
    </>
  );
}

/** Champs texte du formulaire (le booléen « caméras » vient du profil réglementaire, pas de ce formulaire). */
function employerFormValues({ cameras: _cameras, internalRules: _rules, ...rest }: Awaited<ReturnType<typeof getEmployer>>["employer"]) {
  return rest;
}
