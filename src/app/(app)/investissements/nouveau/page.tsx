import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { listEstablishments } from "@/lib/services/account/structure";
import { PageHeader } from "@/components/ui/primitives";
import { establishmentBaselines } from "@/lib/services/finance/investments";
import { todayParis } from "@/lib/web/scope";
import { ScenarioForm } from "../scenario-form";

export const metadata: Metadata = { title: "Nouvelle simulation" };

export default async function NewScenarioPage() {
  const s = await requirePage("investments.manage");
  const ests = (await listEstablishments(s.ctx)).map((r) => ({ id: r.e.id, name: r.e.name }));
  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Investissements"
        title="Nouvelle simulation"
        description="Saisissez le prix, l'apport, l'emprunt et l'EBE de l'affaire : la mensualité et la capacité à rembourser se calculent en direct. Une simulation n'est ni un avis bancaire ni un chiffre comptable."
      />
      <ScenarioForm
        baselines={await establishmentBaselines(
          s.ctx,
          ests.map((e) => e.id),
          todayParis(),
        )}
        id={null}
        establishments={ests}
        initial={{
          name: "",
          kind: "rachat_fonds",
          establishmentId: "",
          price: "",
          fees: "",
          works: "",
          workingCapital: "",
          equity: "",
          loanRatePct: "4",
          loanYears: "7",
          revenueHt: "",
          ebe: "",
          adjustments: "",
          ownerPay: "",
          maintenanceCapex: "",
          notes: "",
        }}
      />
    </>
  );
}
