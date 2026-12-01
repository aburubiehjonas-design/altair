import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../inscription/shell";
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
    <AuthShell brandTitle subtitle="Connectez-vous pour retrouver votre restaurant." footer={<>
      {signupOpen && <p className="mt-5 text-center text-sm lg:text-left"><Link href="/inscription" className="font-medium text-accent hover:underline">Créer un compte pour mon restaurant</Link></p>}
      <p className="mt-4 text-center text-xs text-muted lg:text-left"><Link href="/cgu" className="hover:text-fg">Conditions d&apos;utilisation</Link> · <Link href="/confidentialite" className="hover:text-fg">Confidentialité</Link></p>
      <p className="mt-2 text-center text-xs text-muted lg:text-left">Connexion protégée par double authentification lorsqu&apos;elle est activée sur le compte.</p>
    </>}>
      {expire && <p role="status" className="mb-4 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-warning">Vérification expirée ou trop d&apos;essais. Reconnectez-vous.</p>}
      {confirme && <p role="status" className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success">Adresse e-mail confirmée. Connectez-vous pour démarrer.</p>}
      {nouveau && <p role="status" className="mb-4 rounded-lg border border-success/40 bg-success/5 px-3 py-2 text-sm text-success">Mot de passe enregistré. Connectez-vous avec le nouveau.</p>}
      <LoginForm />
      <p className="mt-4 text-center text-sm"><Link href="/mot-de-passe-oublie" className="font-medium text-accent hover:underline">Mot de passe oublié ?</Link></p>
    </AuthShell>
  );
}
