import Link from "next/link";
import type { StartStep } from "@/lib/services/getting-started";
import { dismissGettingStartedAction } from "@/app/(app)/actions";
import { Badge, Card, CardTitle } from "@/components/ui/primitives";

/** Liste « Bien démarrer » : étapes cochées d'après les données réellement saisies, chacune mène à la page qui la complète. */
export function GettingStarted({ steps, done, total }: { steps: StartStep[]; done: number; total: number }) {
  const all = done === total;
  return (
    <Card className="mb-6" data-getting-started>
      <CardTitle hint={`${done} étape(s) sur ${total}`} action={
        <form action={dismissGettingStartedAction}><button type="submit" className="text-xs text-muted hover:text-fg">Masquer cette liste</button></form>
      }>Bien démarrer avec ALTAIR</CardTitle>
      <p className="mb-3 text-sm text-muted">
        {all ? "Tout est prêt : vos indicateurs se rempliront au fil de vos saisies et imports." : "Quelques réglages pour que vos tableaux de bord affichent vos vrais chiffres. Chaque étape se coche toute seule une fois faite."}
      </p>
      {!all && <p className="mb-3"><Link href="/connect/comptes" className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-sm font-medium text-white hover:bg-accent-strong" data-accounts-cta>Relier vos comptes</Link></p>}
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-border" aria-hidden><div className="h-full bg-accent" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} /></div>
      <p className="mb-3 text-sm"><Link href="/configuration" className="font-medium text-accent hover:underline">Ouvrir la configuration guidée</Link> <span className="text-muted">: toutes les étapes, les informations manquantes et la prochaine chose à faire.</span></p>
      <ol className="grid gap-2 sm:grid-cols-2">
        {steps.map((s) => {
          const body = (
            <>
              <span aria-hidden className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[11px] ${s.done ? "border-success bg-success/15 text-success" : "border-border text-muted"}`}>{s.done ? "✓" : ""}</span>
              <span className="min-w-0">
                <span className={`block text-sm ${s.done ? "text-muted line-through" : "text-fg"}`}>{s.label}</span>
                <span className="block text-[11px] text-muted">{s.hint}</span>
              </span>
              {s.soon && <Badge className="ml-auto shrink-0">bientôt</Badge>}
              {s.optional && !s.soon && !s.done && <Badge className="ml-auto shrink-0">facultatif</Badge>}
              <span className="sr-only">{s.done ? " (fait)" : s.soon ? " (bientôt disponible)" : " (à faire)"}</span>
            </>
          );
          return (
            <li key={s.key} data-step={s.key} data-done={s.done ? "1" : "0"}>
              {s.href ? (
                <Link href={s.href} className="flex items-start gap-3 rounded-lg border border-border px-3 py-2 hover:border-accent">{body}</Link>
              ) : (
                <div className="flex items-start gap-3 rounded-lg border border-dashed border-border px-3 py-2 opacity-80">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}
