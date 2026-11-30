import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { weeklyGroupSummary } from "@/lib/services/group-dashboard";
import { publicAppUrl } from "@/lib/scheduler";
import { todayParis } from "@/lib/web/scope";
import { Alert, Card, CardTitle, PageHeader, buttonClass } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Résumé hebdomadaire du groupe" };

export default async function WeeklySummaryPage() {
  const s = await requirePage("dashboard.view");
  const { summary, dashboard } = await weeklyGroupSummary(s.ctx, s.org.name, todayParis(), publicAppUrl() ?? "https://altair.klencio.fr");
  return (
    <>
      <PageHeader eyebrow={s.org.name} title="Résumé hebdomadaire du groupe"
        description="L'e-mail que vous recevrez chaque lundi : la semaine écoulée comparée à la précédente, pour chaque établissement et pour l'ensemble."
        actions={<Link href={`/groupe?from=${dashboard.period.from}&to=${dashboard.period.to}&cmp=precedente`} className={buttonClass("secondary", "sm")}>Ouvrir le tableau de bord de cette semaine</Link>} />
      <div className="mb-4">
        <Alert tone="warning" title="Aperçu : cet e-mail n'est pas envoyé">
          ALTAIR prépare le résumé mais ne l&apos;envoie à personne pour l&apos;instant. L&apos;envoi automatique du lundi sera activé avec votre accord.
        </Alert>
      </div>
      <Card data-weekly-summary>
        <CardTitle hint="Objet de l'e-mail">{summary.subject}</CardTitle>
        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{summary.text}</pre>
      </Card>
    </>
  );
}
