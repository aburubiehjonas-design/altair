import type { Metadata } from "next";
import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { listEstablishments } from "@/lib/services/account/structure";
import { teamNames } from "@/lib/services/team/team-lecture";
import { DEFAULT_TEAMS } from "@/lib/team/hr";
import { Card, PageHeader } from "@/components/ui/primitives";
import { EmployeeForm } from "../employee-form";
import { QuickHireForm } from "../quick-hire-form";

export const metadata: Metadata = { title: "Nouveau salarié" };

/** Nouveau salarié : embauche en 8 champs par défaut (audit RH R-13), fiche complète avec « ?complet=1 ». */
export default async function NewEmployeePage({ searchParams }: { searchParams: Promise<{ complet?: string }> }) {
  const s = await requirePage("team.manage");
  const full = (await searchParams).complet === "1";
  const [ests, teams] = await Promise.all([listEstablishments(s.ctx), teamNames(s.ctx)]);
  return (
    <>
      <PageHeader
        eyebrow="RH & Planning"
        title="Nouveau salarié"
        description={
          full
            ? "Le matricule est attribué automatiquement. Le contrat saisi ici servira à générer le contrat de travail et le registre du personnel."
            : "8 champs pour le contrat. Le salarié complète le reste lui-même depuis Mon espace."
        }
        actions={
          <LienIci
            href="/equipe"
            className="inline-flex max-sm:hidden h-10 items-center justify-center rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            Retour à l&apos;équipe
          </LienIci>
        }
      />
      <Card className={full ? "max-w-4xl" : "max-w-2xl"}>
        {full ? (
          <EmployeeForm
            establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))}
            teams={[...new Set([...teams, ...DEFAULT_TEAMS])]}
            canSensitive={hasPermission(s.ctx, "team.sensitive")}
          />
        ) : (
          <QuickHireForm establishments={ests.map((r) => ({ id: r.e.id, name: r.e.name }))} />
        )}
      </Card>
      {!full && (
        <p className="mt-3 text-sm text-muted">
          Plusieurs salariés ?{" "}
          <Link href="/equipe/importer" className="font-semibold text-accent hover:underline">
            Importer un fichier
          </Link>
        </p>
      )}
    </>
  );
}
