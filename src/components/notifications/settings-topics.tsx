import { ChevronDown } from "lucide-react";
import { ponctuation } from "@/lib/format/ponctuation";
import Link from "next/link";
import type { getPreferences } from "@/lib/services/core/notification-preferences";
import { CHANNELS, TOPIC_GROUPS } from "@/lib/notify/catalog";
import { Badge } from "@/components/ui/primitives";
import { PrefToggle } from "@/app/(app)/notifications/preferences/client";
import { pluriel } from "@/lib/format/pluriel";

/** Nom court du canal à côté de la case, au téléphone. */
const SHORT: Record<string, string> = { in_app: "ALTAIR", email: "E-mail", push: "Téléphone", sms: "SMS" };

type Topic = Awaited<ReturnType<typeof getPreferences>>["categories"][number];

/** « 5 sujets · téléphone 5, e-mail 3 » : ce qui est allumé se lit sans ouvrir le groupe. */
const summaryOf = (list: Topic[]) => {
  const count = (channel: string) =>
    list.filter((t) => t.channels.some((ch) => ch.channel === channel && ch.mode === "choice" && ch.enabled)).length;
  return `${pluriel(list.length, "sujet")} · ${count("push")} sur le téléphone, ${count("email")} par e-mail`;
};

/** Un sujet et ses cases, un moyen d'envoi par colonne. */
function TopicRow({ c, sms, cols }: { c: Topic; sms: boolean; cols: string }) {
  return (
    <li
      data-pref-topic={c.code}
      className={`grid gap-x-3 gap-y-1 px-4 py-3 @2xl:items-center ${sms ? "grid-cols-2" : "grid-cols-3"} @max-[15rem]:grid-cols-1 ${cols}`}
    >
      <div className="col-span-full @2xl:col-span-1">
        <p className="text-sm font-semibold text-fg">{c.label}</p>
        <p className="mt-0.5 text-xs leading-snug text-muted">{ponctuation(c.description)}</p>
      </div>
      {c.channels
        .filter((ch) => ch.channel !== "sms" || sms)
        .map((ch) => (
          <div key={ch.channel} className="flex min-h-11 items-center gap-2 @2xl:justify-center">
            {ch.mode === "choice" ? (
              <PrefToggle
                category={c.code}
                channel={ch.channel}
                enabled={ch.enabled}
                short={SHORT[ch.channel] ?? ""}
                label={`${c.label} : ${CHANNELS.find((x) => x.code === ch.channel)?.label}`}
              />
            ) : ch.mode === "always" ? (
              <Badge tone="neutral" title="Toujours affiché dans ALTAIR">
                Toujours
              </Badge>
            ) : ch.mode === "elsewhere" ? (
              <Link
                href={ch.href!}
                className="inline-flex min-h-11 items-center text-xs text-accent hover:underline"
                title={`Réglé ${ch.where}`}
                aria-label={`Réglé ailleurs : ${ch.where}`}
              >
                Réglé ailleurs
              </Link>
            ) : (
              <span className="text-xs text-muted">
                <span className="sr-only">Pas envoyé par ce moyen</span>
                <span aria-hidden>—</span>
              </span>
            )}
          </div>
        ))}
    </li>
  );
}

/** Tous les sujets, rangés par groupe quand il y en a beaucoup. */
export function TopicTable({ topics, sms }: { topics: Topic[]; sms: boolean }) {
  const channels = CHANNELS.filter((c) => c.code !== "sms" || sms);
  const cols =
    channels.length === 4
      ? "@2xl:grid-cols-[minmax(0,1fr)_repeat(4,6.5rem)]"
      : "@2xl:grid-cols-[minmax(0,1fr)_repeat(3,7rem)]";
  // Peu de sujets (compte salarié) : une seule liste, rien à ouvrir.
  const groups =
    topics.length > 6
      ? TOPIC_GROUPS.map((g) => ({
          label: g.label,
          topics: g.codes.flatMap((code) => topics.filter((t) => t.code === code)),
        })).filter((g) => g.topics.length > 0)
      : [];
  const row = (c: Topic) => <TopicRow key={c.code} c={c} sms={sms} cols={cols} />;
  return (
    <div className="@container mt-4 rounded-[var(--radius-card)] border border-border bg-surface">
      <div
        aria-hidden
        className={`hidden gap-x-3 border-b border-border px-4 py-2.5 text-xs font-semibold text-muted @2xl:grid ${cols}`}
      >
        <span>Sujet</span>
        {channels.map((c) => (
          <span key={c.code} title={c.hint} className="text-center">
            {c.code === "push" ? "Téléphone, ordinateur" : c.label}
          </span>
        ))}
      </div>
      {groups.length > 1 ? (
        <div className="divide-y divide-border">
          {groups.map((g) => (
            // Replié au téléphone, toujours ouvert à l'ordinateur (règles .phone-fold de globals.css).
            <details key={g.label} className="phone-fold group" data-pref-group={g.label}>
              <summary className="phone-fold-summary flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-fg">{g.label}</span>
                  <span className="mt-0.5 block text-xs text-muted">{summaryOf(g.topics)}</span>
                </span>
                <ChevronDown
                  aria-hidden
                  className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
                />
              </summary>
              <div>
                <h2 className="bg-surface-2/60 px-4 py-2 text-xs font-semibold text-muted max-sm:hidden">{g.label}</h2>
                <ul className="divide-y divide-border border-t border-border">{g.topics.map(row)}</ul>
              </div>
            </details>
          ))}
        </div>
      ) : (
        <ul className="divide-y divide-border">{topics.map(row)}</ul>
      )}
    </div>
  );
}
