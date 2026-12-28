import { offerShown } from "@/lib/billing/switch";
import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { DemoSandbox } from "@/components/site/demo";
import { PAGES } from "@/lib/site/nav";
import { FinalCta, PageHero, SectionHead, delay } from "@/components/site/parts";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "Démonstration interactive d'ALTAIR, sans compte",
  description:
    "Essayez ALTAIR directement dans la page : relevés de température HACCP, planning de la semaine, commande fournisseur et pointeuse, avec des données fictives.",
  path: "/decouvrir/demonstration",
});

export default async function DemoPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Démonstration"
        title={
          <>
            <span className="whitespace-nowrap">N&apos;écoutez pas.</span> <span className="st-grad">Essayez.</span>
          </>
        }
        lead="Quatre gestes du quotidien, à faire vous-même. Sans compte, sans e-mail, avec des données fictives qui ne quittent pas votre écran."
      />
      <section className="st-wrap relative z-10 -mt-10 pb-20 sm:pb-28">
        <div data-reveal="scale">
          <h2 className="sr-only">Essayer ALTAIR</h2>
          <DemoSandbox signupOpen={signupOpen} />
        </div>
      </section>
      <section className="border-t border-border bg-bg py-20 sm:py-28">
        <div className="st-wrap">
          <SectionHead
            eyebrow="Et dans le vrai ALTAIR"
            title="La démonstration montre le geste. Votre compte fait le reste."
          />
          <ul className="mx-auto mt-12 grid max-w-5xl gap-4 md:grid-cols-3">
            {[
              [
                "Vos vrais équipements",
                "Vos frigos, vos zones de nettoyage, vos fournisseurs et vos produits remplacent les exemples.",
              ],
              [
                "Vos tablettes",
                "La tablette de la cuisine s'ouvre sur votre HACCP, celle de l'entrée sur votre pointeuse.",
              ],
              ["Votre équipe", "Chacun reçoit son accès et ne voit que ce qui le concerne."],
            ].map(([t, d], i) => (
              <li key={t} className="st-card st-spot p-7" data-reveal style={delay(i * 110)}>
                <h3 className="font-display text-xl font-bold tracking-[-0.02em]">{t}</h3>
                <p className="mt-2 text-body leading-relaxed text-muted">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <FinalCta
        signupOpen={signupOpen}
        second={
          offerShown()
            ? { href: PAGES.tarifs.href, label: "Voir les tarifs" }
            : { href: PAGES.ecosysteme.href, label: "Voir les modules" }
        }
      />
    </>
  );
}
