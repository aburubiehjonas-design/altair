import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AltairMark } from "@/components/brand/logo";
import { currentSession, currentTablet } from "@/lib/auth/session";
import { signupAvailability } from "@/lib/services/signup";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Connexion" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expire?: string; nouveau?: string; confirme?: string }> }) {
  const existing = await currentSession();
  if (existing && !existing.tablet) redirect("/");
  // Tablette appairée : verrouillée sur son usage (pointage ou HACCP), aucun compte ne s'y ouvre (v0.160).
  if (await currentTablet()) redirect("/tablette");
  const { expire, nouveau, confirme } = await searchParams;
  // Lien « Créer un compte » montré seulement quand l'inscription est vraiment possible (jamais un lien vers « indisponible »).
  const signupOpen = (await signupAvailability()).open;
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgb(47_123_255/0.18),transparent_60%)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <AltairMark className="h-20 w-20" />
          <h1 className="mt-4 text-xl font-semibold tracking-[0.4em] text-fg">ALTAIR</h1>
          <p className="mt-1 text-[11px] tracking-[0.25em] text-silver">RESTAURANT OPERATING SYSTEM</p>
          <p className="mt-4 text-sm text-muted">Tout voir. Tout comprendre. Tout anticiper.</p>
        </div>
        <div className="rounded-2xl border border-border bg-surface/80 p-6 backdrop-blur">
          {expire && <p role="status" className="mb-4 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-warning">Vérification expirée ou trop d&apos;essais. Reconnectez-vous.</p>}
          {confirme && <p role="status" className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success">Adresse e-mail confirmée. Connectez-vous pour démarrer.</p>}
          {nouveau && <p role="status" className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success">Mot de passe enregistré. Connectez-vous avec le nouveau.</p>}
          <LoginForm />
          <p className="mt-4 text-center text-sm"><Link href="/mot-de-passe-oublie" className="text-accent hover:underline">Mot de passe oublié ?</Link></p>
        </div>
        {signupOpen && <p className="mt-4 text-center text-sm"><Link href="/inscription" className="text-accent hover:underline">Créer un compte pour mon restaurant</Link></p>}
        <p className="mt-4 text-center text-[11px] text-muted"><Link href="/cgu" className="hover:text-fg">Conditions d&apos;utilisation</Link> · <Link href="/confidentialite" className="hover:text-fg">Confidentialité</Link></p>
        <p className="mt-2 text-center text-[11px] text-muted">Connexion protégée par double authentification lorsqu&apos;elle est activée sur le compte.</p>
      </div>
    </main>
  );
}
