import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { myChallenges, type StaffChallenge } from "@/lib/services/challenges";
import { scoreText } from "@/lib/team/challenges";
import { todayParis } from "@/lib/web/scope";
import { Badge, EmptyState, PageHeader } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Mes challenges" };
const fmtDay = (d: string) => d.split("-").reverse().join("/");
const medal = (r: number | null) => (r === 1 ? "🥇" : r === 2 ? "🥈" : r === 3 ? "🥉" : r ? `${r}e` : "—");

/** Challenges de l'établissement dans l'application des salariés (V2 §12). */
export default async function MyChallengesPage() {
  const s = await requirePage("self.view");
  const list = await myChallenges(s.ctx, todayParis());
  return (
    <>
      <PageHeader eyebrow="Mon espace" title="Mes challenges" description="Les challenges de votre restaurant, votre progression et les classements, mis à jour à chaque import des ventes de la caisse." />
      {!list.length ? <EmptyState title="Aucun challenge en ce moment">Votre responsable lance les challenges ; vous serez prévenu dès qu&apos;un challenge commence.</EmptyState> : (
        <div className="grid gap-4 lg:grid-cols-2" data-my-challenges>{list.map((c) => <ChallengeCard key={c.id} c={c} />)}</div>
      )}
      <p className="mt-6 text-xs text-muted">Les ventes viennent de la caisse : annulations et remboursements sont déduits. Le classement final est validé par votre responsable avant l&apos;attribution des récompenses.</p>
    </>
  );
}

function ChallengeCard({ c }: { c: StaffChallenge }) {
  const tone = c.state === "en_cours" ? "success" : c.state === "a_venir" ? "info" : "neutral";
  return (
    <article className="overflow-hidden rounded-3xl border border-border bg-surface shadow-xs" data-my-challenge={c.id}>
      <div className="flex items-start gap-4 bg-accent-soft/60 p-5">
        <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-surface text-4xl shadow-xs" aria-hidden>{c.illustration}</span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap gap-1.5">
            <Badge tone={tone}>{c.state === "en_cours" ? "En cours" : c.state === "a_venir" ? "Bientôt" : c.validated ? "Terminé" : "Terminé, en validation"}</Badge>
            {c.state !== "termine" && <Badge>{c.state === "a_venir" ? `Commence le ${fmtDay(c.fromDay)}` : c.timeLeft}</Badge>}
          </div>
          <h2 className="text-lg font-semibold text-fg">{c.name}</h2>
          <p className="text-sm text-muted">{c.objective}</p>
          <p className="mt-1 text-xs text-muted">Du {fmtDay(c.fromDay)} au {fmtDay(c.toDay)}</p>
        </div>
      </div>
      <div className="space-y-4 p-5">
        {c.rewards.length > 0 && (
          <div><p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">Récompenses</p>
            <ul className="flex flex-wrap gap-2 text-sm">{c.rewards.map((r) => <li key={r.rank} className="rounded-full border border-border px-3 py-1">{medal(r.rank)} {r.label}</li>)}</ul></div>
        )}
        {c.unavailable ? <p className="text-sm text-muted">Classement indisponible pour le moment.</p> : c.me && (
          <div className="rounded-2xl border border-accent/30 bg-accent-soft/40 p-4" data-my-progress>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">Ma progression</p>
            {c.me.rank === null && c.me.score === null ? <p className="text-sm">Pas encore de vente comptée pour vous. À vous de jouer !</p> : (
              <p className="text-sm"><span className="text-2xl font-bold text-fg">{medal(c.me.rank)}</span> sur {c.me.participants} · <span className="num font-semibold">{scoreText(c.metric, c.me.score)}</span>
                {c.me.ahead && <span className="block text-xs text-muted">Encore {c.me.ahead} pour passer devant.</span>}</p>
            )}
          </div>
        )}
        {c.rankings.map((w) => (
          <div key={w.key}>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{w.label}</p>
            {!w.lines.length ? <p className="text-sm text-muted">Pas encore de vente.</p> : (
              <ol className="divide-y divide-border rounded-xl border border-border text-sm">{w.lines.slice(0, 5).map((l, i) => (
                <li key={`${l.name}-${i}`} className={`flex items-center justify-between px-3 py-1.5 ${l.me ? "bg-accent-soft/50 font-semibold" : ""}`}>
                  <span>{medal(l.rank)} {l.name}{l.me ? " (moi)" : ""}</span>
                  <span className="num">{l.score === null ? "" : scoreText(c.metric, l.score)}</span>
                </li>
              ))}</ol>
            )}
          </div>
        ))}
      </div>
    </article>
  );
}
