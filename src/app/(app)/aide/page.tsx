import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, LayoutGrid, Mail, Search, Smartphone, Sparkles, UserRound } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { EDITOR } from "@/lib/site/legal";
import { Card, CardTitle, PageHeader } from "@/components/ui/primitives";
import { menuCategories } from "../menu-categories";

export const metadata: Metadata = { title: "Aide" };

/**
 * Page « Aide » (audit HACCP + pages communes, tour 1) : le menu du compte menait à /aide, qui n'existait pas (404).
 * Un point d'entrée simple : chercher, ouvrir un module, installer les applications, réponses courtes aux questions
 * qu'on se pose le premier jour, et le contact. Seuls les modules ouverts à ce compte sont proposés (`menuCategories`).
 */
export default async function AidePage() {
  const s = await requirePage();
  const modules = menuCategories(s).filter((c) => c.code !== "reglages" && c.code !== "espace");
  const mail = EDITOR.email;
  // Audit du 23/12 (CO-01) : la recherche suit le même droit que la loupe de l'en-tête (sinon « Accès refusé »).
  const search = hasPermission(s.ctx, "dashboard.view");
  const links = [
    ...(search
      ? [
          {
            href: "/recherche",
            icon: Search,
            label: "Chercher",
            text: "Une page, un salarié, un produit, un appareil.",
          },
        ]
      : []),
    { href: "/modules", icon: LayoutGrid, label: "Mes modules", text: "Tous les modules de votre abonnement." },
    {
      href: "/aide/applications",
      icon: Smartphone,
      label: "Les applications",
      text: "Installer HACCP, Planning, Pointeuse, Commande et Marketing.",
    },
    { href: "/profil", icon: UserRound, label: "Mon compte", text: "Nom, e-mail, mot de passe." },
    ...(s.user.platformAdmin
      ? [{ href: "/nouveautes", icon: Sparkles, label: "Nouveautés", text: "Ce qui a changé à chaque version." }]
      : []),
  ];
  const faq = [
    search
      ? {
          q: "Comment trouver une page rapidement ?",
          a: "Touchez la loupe en haut de l'écran ou appuyez sur Ctrl K (⌘ K sur Mac), puis tapez quelques lettres : « frigo », « commande », « planning ».",
        }
      : {
          q: "Comment trouver une page rapidement ?",
          a: "Ouvrez le menu : il ne montre que les pages de votre rôle. La personne qui gère le restaurant peut vous ouvrir d'autres pages.",
        },
    {
      q: "Que veut dire « Donnée manquante » ?",
      a: "ALTAIR n'invente jamais un chiffre : quand une information n'a pas encore été reçue ou saisie, elle est marquée « Donnée manquante » au lieu d'afficher 0. Une liste vide indique « Rien pour l'instant ».",
    },
    {
      q: "Comment relier une tablette ou un téléphone ?",
      a: "Installez l'application depuis l'App Store ou Google Play, puis suivez la page Les applications : la tablette HACCP, la pointeuse et la commande se relient avec un code, le planning et le marketing avec votre compte.",
    },
    {
      q: "J'ai oublié mon mot de passe.",
      a: "Sur la page de connexion, touchez « Mot de passe oublié » : un lien de nouveau mot de passe arrive par e-mail.",
    },
  ];
  return (
    <>
      <PageHeader title="Aide" meta="Trouver une page, installer les applications, nous écrire." />
      <ul className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-aide-links>
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="flex h-full items-start gap-3 rounded-[var(--radius-card)] border border-border bg-surface p-4 hover:border-accent"
            >
              <l.icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0">
                <span className="block font-semibold text-fg">{l.label}</span>
                <span className="mt-0.5 block text-sm text-muted">{l.text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {modules.length > 0 && (
        <Card className="mb-6" data-aide-modules>
          <CardTitle hint="Ouvrir un module de votre abonnement.">Vos modules</CardTitle>
          <ul className="divide-y divide-border">
            {modules.map((c) => (
              <li key={c.code}>
                <Link
                  href={c.href}
                  className="flex min-h-11 items-center justify-between gap-3 py-2 font-medium text-fg hover:text-accent"
                >
                  {c.label}
                  <ArrowRight className="h-4 w-4 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-6" data-aide-faq>
        <CardTitle>Questions fréquentes</CardTitle>
        <div className="divide-y divide-border">
          {faq.map((f) => (
            <details key={f.q} className="group py-2">
              {/* Tour 5 pages communes (v0.786) : la flèche montre que la question s'ouvre d'un toucher. */}
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-medium text-fg [&::-webkit-details-marker]:hidden">
                {f.q}
                <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <p className="pb-2 text-sm leading-relaxed text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </Card>

      <Card data-aide-contact>
        <CardTitle>Nous écrire</CardTitle>
        <p className="text-sm text-muted">
          Une question, un problème sur une page ou une application : écrivez-nous, nous répondons par e-mail.
        </p>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm">
          {mail && (
            <a
              href={`mailto:${mail}?subject=${encodeURIComponent("Assistance ALTAIR")}`}
              className="inline-flex min-h-11 items-center gap-2 font-medium text-accent hover:underline"
            >
              <Mail className="h-4 w-4" aria-hidden />
              {mail}
            </a>
          )}
          <Link
            href="/assistance"
            className="inline-flex min-h-11 items-center font-medium text-accent hover:underline"
          >
            Page d&apos;assistance
          </Link>
        </div>
      </Card>
    </>
  );
}
