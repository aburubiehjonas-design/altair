import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/structure";
import { teamNames } from "@/lib/services/team";
import { DEFAULT_TEAMS } from "@/lib/team/hr";
import { Card, PageHeader } from "@/components/ui/primitives";
import { EmployeeForm } from "../employee-form";

export const metadata: Metadata = { title: "Nouveau salarié" };

export default async function NewEmployeePage() {
  const s = await requirePage("team.manage");
  const [ests, teams] = await Promise.all([listEstablishments(s.ctx), teamNames(s.ctx)]);
  return (
    <>
      <PageHeader eyebrow="ALTAIR Équipe" title="Nouveau salarié" description="Le matricule est attribué automatiquement. Le contrat saisi ici servira à générer le contrat de travail et le registre du personnel."
        actions={<Link href="/equipe" className="inline-flex h-9 items-center justify-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Retour à l&apos;équipe</Link>} />
      <Card className="max-w-4xl">
        <EmployeeForm establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))} teams={[...new Set([...teams, ...DEFAULT_TEAMS])]} canSensitive={hasPermission(s.ctx, "team.sensitive")} />
      </Card>
    </>
  );
}
