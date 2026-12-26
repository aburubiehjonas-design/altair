import { LienIci } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { coversAllEstablishments } from "@/lib/services/core/scope";
import { AVAILABILITY_LABEL, type Availability } from "@/lib/integrations/registry";
import { connectorDetail } from "@/lib/services/account/connect";
import { Alert, Badge, PageHeader, buttonClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { InfosConnecteur } from "./connecteur-infos";
import { Connexions } from "./connexions";
import { HistoriqueLectures } from "./historique-lectures";

export const metadata: Metadata = { title: "ALTAIR Connect" };

const AVAIL_TONE: Record<Availability, "success" | "warning" | "danger" | "neutral"> = {
  verified: "success",
  to_verify: "warning",
  access_required: "neutral",
  unavailable: "danger",
};
const num = (v: unknown) => (typeof v === "string" && /^\d{1,7}$/.test(v) ? Number(v) : null);

export default async function ConnectorPage({
  params,
  searchParams,
}: {
  params: Promise<{ provider: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("connect.view");
  const { provider } = await params;
  const sp = await searchParams;
  const d = await connectorDetail(s.ctx, provider);
  if (!d) notFound();
  const { def } = d;
  const manage = hasPermission(s.ctx, "connect.manage");
  const canSync = hasPermission(s.ctx, "bank.manage");
  const wholeAccount = await coversAllEstablishments(s.ctx);
  const erased = sp.deconnecte === "1" ? { records: num(sp.efface) ?? 0, history: num(sp.historique) ?? 0 } : null;

  return (
    <>
      <PageHeader
        eyebrow="Réglages"
        title={def.name}
        meta="L'état ci-dessous vient des derniers appels réels chez l'éditeur."
        actions={
          <LienIci href="/administration/connexions" className={buttonClass("secondary", "sm")}>
            ← Connexions
          </LienIci>
        }
      />

      {erased && (
        <div className="mb-4" aria-live="polite">
          <Alert
            tone="success"
            title={`${def.name} déconnecté. Accès effacé${erased.records ? `, ${pluriel(erased.records, "donnée lue effacée")}` : ""}${erased.history ? `, ${pluriel(erased.history, "ligne d'historique effacée", "lignes d'historique effacées")}` : ""}. Rien n'a été supprimé chez l'éditeur.`}
          />
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2" data-connector-detail={def.provider}>
        <Badge tone={AVAIL_TONE[d.availability]}>{AVAILABILITY_LABEL[d.availability]}</Badge>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Connexions d={d} manage={manage} canSync={canSync} wholeAccount={wholeAccount} />
        <InfosConnecteur d={d} />
      </div>

      {d.syncable && <HistoriqueLectures history={d.history} />}
    </>
  );
}
