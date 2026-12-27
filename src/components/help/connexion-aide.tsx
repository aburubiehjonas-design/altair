import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { LOCK_MINUTES } from "@/lib/services/core/auth";

const LINK = "font-medium text-accent hover:underline";

/**
 * Aide pour qui n'arrive pas à entrer (audit 360°, chantier 17, tour 75) : toute l'aide d'ALTAIR s'ouvre une fois connecté.
 * Repliée, sans script ; la page Assistance s'ouvre aussi dans les applications des stores.
 */
export function ConnexionAide() {
  return (
    <details className="group mt-6 rounded-btn border border-border bg-surface" data-connexion-aide>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold text-fg">
        Je n&apos;arrive pas à me connecter
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180" />
      </summary>
      <dl className="space-y-4 px-4 pt-2 pb-4 text-sm text-muted [&_dt]:font-semibold [&_dt]:text-fg">
        <div>
          <dt>Mon mot de passe est refusé</dt>
          <dd>
            Touchez l&apos;œil pour le relire : majuscules, chiffres, espace en trop. Après plusieurs essais, attendez{" "}
            {LOCK_MINUTES} minutes.
          </dd>
        </div>
        <div>
          <dt>Je ne le connais plus</dt>
          <dd>
            Ouvrez{" "}
            <Link href="/mot-de-passe-oublie" className={LINK}>
              Mot de passe oublié
            </Link>
            . Le lien arrive par e-mail : regardez aussi les indésirables.
          </dd>
        </div>
        <div>
          <dt>Je suis salarié et je n&apos;ai jamais eu d&apos;accès</dt>
          <dd>Demandez-le à votre responsable : il vous envoie une invitation ou vous donne un lien.</dd>
        </div>
        <div>
          <dt>C&apos;est la tablette du restaurant</dt>
          <dd>Un responsable la relie avec un code, sans mot de passe.</dd>
        </div>
      </dl>
      <p className="border-t border-border px-4 py-1 text-sm">
        <Link href="/assistance" className={`${LINK} inline-flex min-h-11 items-center`}>
          Toujours bloqué ? Écrire ou appeler ALTAIR
        </Link>
      </p>
    </details>
  );
}
