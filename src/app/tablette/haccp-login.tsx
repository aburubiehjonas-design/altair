"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { operatorStartAction } from "./actions";

type Person = { id: string; label: string; team: string };

/** Tablette de service : chaque salarié touche son nom et tape son code PIN ; ce qu'il fait porte son nom. */
export function HaccpLogin({ people, target = "/tablette", haccpOnly = false }: { people: Person[]; target?: string; haccpOnly?: boolean }) {
  const router = useRouter();
  const [who, setWho] = useState<Person | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const teams = [...new Set(people.map((p) => p.team))];

  const submit = async () => {
    if (!who || pin.length < 4) return;
    setBusy(true); setError(null);
    try {
      const r = await operatorStartAction({ employeeId: who.id, pin });
      if (r.ok) { router.replace(target); router.refresh(); return; }
      setError(r.message); setPin("");
    } catch { setError("Pas de réseau : réessayez dans un instant."); }
    setBusy(false);
  };
  const press = (k: string) => {
    if (k === "⌫") setPin((v) => v.slice(0, -1));
    else if (k === "OK") void submit();
    else setPin((v) => (v.length < 6 ? v + k : v));
  };

  if (!people.length) return <p className="rounded-2xl border border-border bg-surface p-6 text-center text-muted shadow-xs">Aucun salarié n&apos;a encore de code PIN. Le responsable les crée dans Pointeuse, « Codes PIN » : c&apos;est le même code pour pointer et pour la tablette.</p>;

  if (who) return (
    <div className="mx-auto max-w-sm rounded-2xl border border-border bg-surface p-5 shadow-xs">
      <p className="text-center text-lg font-semibold">{who.label}</p>
      <p className="mb-4 text-center text-sm text-muted">Tapez votre code pour ouvrir la tablette</p>
      {error && <p role="alert" className="mb-3 rounded-xl bg-danger/12 p-3 text-center text-sm font-medium text-danger">{error}</p>}
      <p className="mb-4 text-center font-mono text-3xl tracking-[0.5em]" aria-label={`${pin.length} chiffre(s) saisi(s)`}>{pin.replace(/./g, "•") || " "}</p>
      <div className="grid grid-cols-3 gap-3">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0", "OK"].map((k) => (
          <button key={k} type="button" disabled={busy || (k === "OK" && pin.length < 4)} onClick={() => press(k)} aria-label={k === "⌫" ? "Effacer" : k === "OK" ? "Valider le code" : k}
            className={`h-16 rounded-xl text-2xl font-semibold touch-manipulation disabled:opacity-40 ${k === "OK" ? "bg-accent text-white" : "border border-border bg-surface-2"}`}>
            {k === "OK" && busy ? "…" : k}
          </button>
        ))}
      </div>
      <button type="button" onClick={() => { setWho(null); setPin(""); setError(null); }} className="mt-4 w-full rounded-[10px] py-2 text-sm text-muted hover:text-fg">Annuler</button>
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
        <ShieldCheck className="h-8 w-8 shrink-0 text-accent" aria-hidden />
        <div><p className="text-lg font-semibold">{haccpOnly ? "Qui fait le relevé ?" : "Qui utilise la tablette ?"}</p><p className="text-sm text-muted">Touchez votre nom puis tapez votre code. La tablette se referme seule après quelques minutes sans toucher l&apos;écran.</p></div>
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
