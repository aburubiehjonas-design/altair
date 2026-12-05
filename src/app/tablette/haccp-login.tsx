"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { operatorStartAction } from "./actions";
import { PinPad } from "./pin-pad";

type Person = { id: string; label: string; team: string };

/** Tablette HACCP : chaque salarié touche son nom et tape son code PIN ; ses relevés portent son nom. */
export function HaccpLogin({ people }: { people: Person[] }) {
  const router = useRouter();
  const [who, setWho] = useState<Person | null>(null);
  const teams = [...new Set(people.map((p) => p.team))];

  if (!people.length) return <p className="rounded-2xl border border-border bg-surface p-6 text-center text-muted shadow-xs">Aucun salarié n&apos;a encore de code PIN. Le plus simple : le responsable fixe un code unique pour l&apos;établissement dans HACCP, « Tablettes et téléphones ».</p>;

  if (who) return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-xs">
      <p className="text-center text-lg font-semibold">{who.label}</p>
      <p className="mb-4 text-center text-sm text-muted">Tapez votre code pour ouvrir l&apos;HACCP</p>
      <PinPad max={6} onSubmit={async (pin) => {
        const r = await operatorStartAction({ employeeId: who.id, pin });
        if (r.ok) { router.replace("/haccp"); router.refresh(); return null; }
        return r.message;
      }} />
      <button type="button" onClick={() => setWho(null)} className="mt-4 w-full rounded-[10px] py-2 text-sm text-muted hover:text-fg">Annuler</button>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
        <ShieldCheck className="h-8 w-8 shrink-0 text-accent" aria-hidden />
        <div><p className="text-lg font-semibold">Qui fait le relevé ?</p><p className="text-sm text-muted">Touchez votre nom puis tapez votre code. La tablette se referme seule après quelques minutes sans toucher l&apos;écran.</p></div>
      </div>
      {teams.map((t) => (
        <section key={t} aria-label={t}>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">{t}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {people.filter((p) => p.team === t).map((p) => (
              <li key={p.id}><button type="button" onClick={() => setWho(p)} className="h-16 w-full rounded-2xl border border-border bg-surface px-4 text-left text-lg font-semibold shadow-xs touch-manipulation hover:border-border-strong hover:bg-surface-2">{p.label}</button></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
