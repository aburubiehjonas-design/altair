import { RestaurantFiche } from "@/components/ui/lien-ici";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { segmentLabel } from "@/lib/marketing/rules";
import {
  Apercu,
  AutresGestes,
  Envoi,
  Fermetures,
  OuverturesEtClics,
  Remise,
  Resultats,
  Suite,
} from "./campagne-parties";
import { FigureCard } from "@/components/finance/figure";
import { CampaignError, campaignReturn, getCampaign } from "@/lib/services/marketing/marketing";
import { activeMailConfig } from "@/lib/services/core/mail";
import { todayParis } from "@/lib/web/scope";
import { Badge, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Campagne" };
const stamp = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const btn =
  "inline-flex h-11 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9";
export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requirePage("marketing.view");
  const { id } = await params;
  const c = await getCampaign(s.ctx, id, todayParis()).catch((e) => {
    if (e instanceof CampaignError) notFound();
    throw e;
  });
  const manage = hasPermission(s.ctx, "marketing.manage");
  const draft = c.status === "brouillon";
  const mail = manage ? await activeMailConfig(s.ctx.organizationId) : null;
  const ret = await campaignReturn(s.ctx, c, todayParis());
  // Boîte refusée par Gmail ou déliée : la file attend, « Envoi en cours » n'était plus vrai (C04-279).
  const stopped = manage && !mail && !s.org.isDemo && !!c.delivery?.pending;
  return (
    <>
      <RestaurantFiche id={c.establishmentId} />
      <PageHeader
        eyebrow={`Marketing · Newsletter · ${c.establishment}`}
        title={c.title}
        meta={`${segmentLabel(c.segment)}${c.sentAt ? ` · envoyée le ${stamp(c.sentAt)}` : ""}`}
        actions={
          manage && draft ? (
            <Link href={`/marketing/${c.id}/modifier`} className={btn}>
              <Pencil className="h-4 w-4" aria-hidden />
              Modifier
            </Link>
          ) : undefined
        }
      />
      <div className="mb-4">
        <Badge tone={draft ? "neutral" : c.delivery?.pending ? "warning" : "success"}>
          {draft
            ? "Brouillon"
            : c.delivery?.pending
              ? stopped
                ? "Envoi arrêté"
                : c.heldUntil
                  ? "Part à 9 h"
                  : "Envoi en cours"
              : "Envoyée"}
        </Badge>
      </div>
      {c.delivery && c.delivery.pending + c.delivery.failed > 0 && (
        <Remise
          c={c}
          delivery={c.delivery}
          stopped={stopped}
          resend={manage && !!mail && !s.org.isDemo}
          manage={manage}
        />
      )}
      {c.restants > 0 && <Suite c={c} />}
      {manage && <Fermetures c={c} />}
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_380px]">
        <Apercu c={c} manage={manage} />
        <div className="min-w-0 space-y-6">
          {ret && (
            <div>
              <FigureCard figure={ret} />
            </div>
          )}
          {c.results && <OuverturesEtClics results={c.results} recipients={c.recipientsCount} />}
          {c.results && <Resultats results={c.results} recipients={c.recipientsCount} />}
          {manage && draft && <Envoi c={c} mail={!!mail} isDemo={s.org.isDemo} email={s.user.email} />}
          {manage && <AutresGestes id={c.id} draft={draft} />}
        </div>
      </div>
    </>
  );
}
