import Link from "next/link";
import { ChevronUp } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { kindDef, statusDef } from "@/lib/feedback/rules";
import { voteAction } from "./actions";

export const frDay = (d: Date) =>
  d.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
export const frDateTime = (d: Date) =>
  d.toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function StatusBadge({ status }: { status: string }) {
  const d = statusDef(status);
  return <Badge tone={d.tone}>{d.label}</Badge>;
}
export function KindBadge({ kind }: { kind: string }) {
  return (
    <Badge tone={kind === "probleme" ? "danger" : kind === "question" ? "info" : "neutral"}>
      {kindDef(kind).label}
    </Badge>
  );
}

/** Bouton de vote : formulaire simple (marche sans JavaScript). */
export function VoteButton({
  id,
  votes,
  voted,
  disabled,
}: {
  id: string;
  votes: number;
  voted: boolean;
  disabled?: boolean;
}) {
  return (
    <form action={voteAction}>
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={disabled}
        aria-pressed={voted}
        title={disabled ? "Vote indisponible" : voted ? "Retirer ma voix" : "Je soutiens cette idée"}
        className={`num flex h-14 w-12 shrink-0 flex-col items-center justify-center rounded-xl border text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${voted ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-fg shadow-xs hover:border-accent hover:bg-accent-soft"}`}
      >
        <ChevronUp className="h-4 w-4" aria-hidden />
        <span>{votes}</span>
        <span className="sr-only">voix</span>
      </button>
    </form>
  );
}

export function IdeaLink({ id, number, title }: { id: string; number: number; title: string }) {
  return (
    <Link href={`/idees/${id}`} className="font-semibold text-fg hover:text-accent">
      <span className="font-medium text-muted">n°{number}</span> {title}
    </Link>
  );
}
