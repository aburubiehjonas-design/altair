import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { canSeeAllHistory, deliveryStats, listDeliveries } from "@/lib/services/core/notification-center";
import { CHANNELS, channelLabel, deliveryStatusLabel } from "@/lib/notify/catalog";
import { Badge, Card, EmptyState, PageHeader, tableClass } from "@/components/ui/primitives";
import { frDateTime } from "../../idees/ui";

export const metadata: Metadata = { title: "Historique des notifications" };

const tone = (s: string) =>
  (s === "envoye"
    ? "success"
    : s === "echec"
      ? "danger"
      : s === "en_attente"
        ? "info"
        : s === "simule"
          ? "warning"
          : "neutral") as "success";

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ canal?: string; equipe?: string }>;
}) {
  const s = await requirePage();
  const q = await searchParams;
  const all = q.equipe === "1" && canSeeAllHistory(s.ctx);
  const channel = CHANNELS.some((c) => c.code === q.canal) ? q.canal! : null;
  const [rows, stats] = await Promise.all([
    listDeliveries(s.ctx, { all, channel, limit: 200 }),
    all ? deliveryStats(s.ctx) : Promise.resolve([]),
  ]);
  const href = (o: { canal?: string | null; equipe?: boolean }) => {
    const p = new URLSearchParams();
    if (o.canal) p.set("canal", o.canal);
    if (o.equipe) p.set("equipe", "1");
    const x = p.toString();
    return `/notifications/historique${x ? `?${x}` : ""}`;
  };
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1.5 text-xs font-medium ${active ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg"}`;
  return (
    <>
      <PageHeader
        eyebrow="Mon espace"
        title="Historique des envois"
        description="Chaque notification, canal par canal : envoyée, en attente, en échec, simulée ou coupée par une préférence. Le texte complet n'est pas conservé ; l'historique est effacé après 180 jours."
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <Link href={href({ equipe: all })} className={chip(!channel)}>
          Tous les canaux
        </Link>
        {CHANNELS.map((c) => (
          <Link key={c.code} href={href({ canal: c.code, equipe: all })} className={chip(channel === c.code)}>
            {c.label}
          </Link>
        ))}
        {canSeeAllHistory(s.ctx) && (
          <Link href={href({ canal: channel, equipe: !all })} className={`${chip(all)} ml-auto`}>
            {all ? "Toute l'équipe" : "Seulement moi"} · changer
          </Link>
        )}
      </div>
      {all && stats.length > 0 && (
        <Card className="mb-4 text-sm">
          <p className="mb-1.5 text-body font-semibold text-fg">30 derniers jours</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-muted">
            {CHANNELS.map((c) => {
              const mine = stats.filter((x) => x.channel === c.code);
              if (!mine.length) return null;
              return (
                <li key={c.code}>
                  {c.label} : {mine.map((x) => `${x.n} ${deliveryStatusLabel(x.status).toLowerCase()}`).join(", ")}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      {!rows.length ? (
        <EmptyState title="Aucun envoi">Les notifications envoyées apparaîtront ici.</EmptyState>
      ) : (
        <Card className="overflow-x-auto !p-0">
          <table className={tableClass + " [&_th]:whitespace-nowrap"}>
            <thead>
              <tr>
                <th>Quand</th>
                {all && <th>Pour</th>}
                <th>Sujet</th>
                <th>Canal</th>
                <th>Titre</th>
                <th>État</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-xs text-muted">{frDateTime(r.createdAt)}</td>
                  {all && <td className="whitespace-nowrap text-sm">{r.who}</td>}
                  <td className="whitespace-nowrap text-xs">{r.category}</td>
                  <td className="whitespace-nowrap text-xs">
                    {channelLabel(r.channel)}
                    {r.target ? ` · ${r.target}` : ""}
                  </td>
                  <td className="min-w-64 text-sm">{r.title}</td>
                  <td>
                    <Badge tone={tone(r.status)} title={r.error ?? undefined}>
                      {deliveryStatusLabel(r.status)}
                    </Badge>
                    {r.error && <span className="mt-0.5 block max-w-xs text-xs text-muted">{r.error}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
