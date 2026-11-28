import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { getEmployer } from "@/lib/services/hr-documents";
import { Card, PageHeader, Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { EmployerForm } from "./employer-form";

export const metadata: Metadata = { title: "Mentions employeur" };

export default async function EmployerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("team.manage");
  const scope = await loadScope(s.ctx, await searchParams, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  if (!est) return <PageHeader eyebrow="ALTAIR Équipe" title="Mentions employeur" description="Créez d'abord un établissement dans Administration." />;
  const { employer, establishment } = await getEmployer(s.ctx, est.id);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Mentions employeur"
        description="Ces informations sont reprises automatiquement dans les contrats, avenants, attestations et certificats de travail. Faites relire une fois les modèles par votre expert-comptable."
        actions={<Link href="/equipe" className="text-sm text-muted hover:text-fg">Retour à l&apos;équipe</Link>} />
      {scope.establishments.length > 1 && (
        <form method="get" className="mb-4 flex items-end gap-2">
          <div><label htmlFor="em-e" className="mb-1 block text-[11px] text-muted">Établissement</label><Select id="em-e" name="e" defaultValue={est.id} className="h-9 text-[13px]">{scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
          <button className={buttonClass("secondary", "sm") + " h-9"}>Afficher</button>
        </form>
      )}
      <Card className="max-w-3xl">
        <p className="mb-4 text-sm text-muted">Société : <span className="text-fg">{employer.companyName}</span>{employer.siren ? ` · SIREN ${employer.siren}` : ""} · Établissement : <span className="text-fg">{employer.establishmentName}</span></p>
        <EmployerForm key={est.id} establishmentId={est.id} values={{ ...employer, addressLine: establishment.addressLine, postalCode: establishment.postalCode, city: establishment.city }} />
      </Card>
    </>
  );
}
