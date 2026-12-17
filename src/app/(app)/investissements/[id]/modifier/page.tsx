import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { ScenarioError, establishmentBaselines, getScenario } from "@/lib/services/finance/investments";
import { listEstablishments } from "@/lib/services/account/structure";
import { PageHeader } from "@/components/ui/primitives";
import { todayParis } from "@/lib/web/scope";
import { ScenarioForm } from "../../scenario-form";

export const metadata: Metadata = { title: "Modifier la simulation" };
const txt = (v: string | null) => (v === null ? "" : (v.includes(".") ? v.replace(/\.?0+$/, "") : v).replace(".", ","));

export default async function EditScenarioPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("investments.manage");
  const { id } = await params;
  const g = await getScenario(s.ctx, id).catch((e) => {
    if (e instanceof ScenarioError) notFound();
    throw e;
  });
  const r = g.scenario;
  const ests = (await listEstablishments(s.ctx)).map((x) => ({ id: x.e.id, name: x.e.name }));
  return (
    <>
      <PageHeader eyebrow="ALTAIR Investissements" title={`Modifier : ${r.name}`} />
      <ScenarioForm
        baselines={await establishmentBaselines(
          s.ctx,
          ests.map((e) => e.id),
          todayParis(),
        )}
        id={r.id}
        establishments={ests}
        initial={{
          name: r.name,
          kind: r.kind,
          establishmentId: r.establishmentId ?? "",
          price: txt(r.price),
          fees: txt(r.fees),
          works: txt(r.works),
          workingCapital: txt(r.workingCapital),
          equity: txt(r.equity),
          loanRatePct: txt(r.loanRatePct),
          loanYears: String(r.loanYears),
          revenueHt: txt(r.revenueHt),
          ebe: txt(r.ebe),
          adjustments: txt(r.adjustments),
          ownerPay: txt(r.ownerPay),
          maintenanceCapex: txt(r.maintenanceCapex),
          notes: r.notes ?? "",
        }}
      />
    </>
  );
}
