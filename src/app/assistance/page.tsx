import type { Metadata } from "next";
import Link from "next/link";
import { EyeOff, KeyRound, LogIn, Mail, Phone, UserX, WifiOff } from "lucide-react";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { sitePageMeta } from "@/lib/site/social";
import { EDITOR } from "@/lib/site/legal";
import { formatPhone } from "@/lib/contact";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { storeAppIcon } from "@/components/site/stores";
import { Img } from "@/components/ui/img";
import { telHref } from "@/components/purchasing/order-mail-notice";

export const metadata: Metadata = sitePageMeta({
  title: "Assistance",
  description:
    "Aide et contact ALTAIR : connexion, mot de passe oublié, applications HACCP, Planning, Pointeuse, Commande et Marketing, suppression du compte et des données.",
  path: "/assistance",
});

const CARD = "rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-6";
const CONTACT_LINK = "flex min-h-14 items-center gap-3 rounded-btn px-4 py-2.5";
const QUESTION = "py-4 last:pb-0";
const TITLE = "mb-1 flex items-center gap-2 font-semibold";
const ICON = "h-4.5 w-4.5 shrink-0 text-accent";

/**
 * Page d'assistance (v0.499) : adresse « Support URL » des 5 applications sur l'App Store et Google Play.
 * Apple a refusé /decouvrir (règle 1.5, 16/12/2026) : il faut une page qui dit comment poser une question et obtenir de l'aide.
 * Aucun lien de création de compte (règle Apple 3.1.1) : la page s'ouvre aussi dans les applications.
 */
export default function AssistancePage() {
  const e = EDITOR;
  const mail = e.email;
  const phone = formatPhone(e.phone);
  return (
    <LegalPage title="Assistance" dated={false}>
      <section data-support-contact className={CARD}>
        <h2>Nous contacter</h2>
        <p>
          Une question, un problème dans une application ou sur le site : écrivez-nous, nous vous répondons par e-mail.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {mail ? (
            <a
              href={`mailto:${mail}?subject=${encodeURIComponent("Assistance ALTAIR")}`}
              className={`${CONTACT_LINK} bg-accent text-white hover:brightness-110`}
            >
              <Mail className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block font-semibold">Écrire un e-mail</span>
                <span className="block break-words text-sm">{mail}</span>
              </span>
            </a>
          ) : (
            <Value v={null} what="e-mail de contact" />
          )}
          {phone ? (
            <a
              href={telHref(phone)}
              className={`${CONTACT_LINK} border border-border-strong bg-surface text-fg hover:bg-surface-2`}
              data-support-phone
            >
              <Phone className="h-5 w-5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0">
                <span className="block font-semibold">Appeler</span>
                <span className="block text-sm">{phone}</span>
              </span>
            </a>
          ) : (
            <Value v={null} what="téléphone" />
          )}
        </div>
        <p className="mt-4">
          <strong>Pour aller plus vite, indiquez :</strong> le nom de votre restaurant, l&apos;application concernée (et
          iPhone, iPad ou Android) et, si possible, une capture d&apos;écran.
        </p>
        <p data-support-idees>
          Une idée pour ALTAIR ? Écrivez-nous aussi :{" "}
          {mail ? (
            <a
              href={`mailto:${mail}?subject=${encodeURIComponent("Idée pour ALTAIR")}`}
              className="text-accent hover:underline"
            >
              envoyer mon idée
            </a>
          ) : (
            <Value v={null} what="e-mail de contact" />
          )}
          . Ce qu&apos;elle devient est écrit à l&apos;
          <a href="/cgu#article-14" className="text-accent hover:underline">
            article 14 des CGU
          </a>
          .
        </p>
      </section>
      <section data-support-faq className={CARD}>
        <h2>Questions fréquentes</h2>
        <div className="divide-y divide-border">
          <div className={QUESTION}>
            <h3 className={TITLE}>
              <LogIn className={ICON} aria-hidden />
              Comment me connecter ?
            </h3>
            <p>
              Avec l&apos;e-mail (ou le nom d&apos;utilisateur) et le mot de passe de votre compte ALTAIR. Salarié :
              votre responsable vous donne vos identifiants, ou un code pour relier l&apos;appareil du restaurant
              (HACCP, Pointeuse, Commande).
            </p>
          </div>
          <div className={QUESTION}>
            <h3 className={TITLE}>
              <KeyRound className={ICON} aria-hidden />
              J&apos;ai oublié mon mot de passe
            </h3>
            <p>
              Demandez un lien sur la page{" "}
              <Link href="/mot-de-passe-oublie" className="text-accent hover:underline">
                Mot de passe oublié
              </Link>{" "}
              : il arrive par e-mail et reste valable une heure. Rien reçu ? Regardez les indésirables, ou demandez un
              lien à votre responsable : il le crée depuis Équipe et accès.
            </p>
          </div>
          <div className={QUESTION}>
            <h3 className={TITLE}>
              <WifiOff className={ICON} aria-hidden />
              L&apos;application affiche « Pas de connexion »
            </h3>
            <p>
              Vérifiez le Wi-Fi ou les données mobiles : la page revient dès que la connexion est rétablie. Les relevés
              HACCP et les pointages faits sans réseau restent sur l&apos;appareil, puis partent tout seuls.
            </p>
          </div>
          <div className={QUESTION}>
            <h3 className={TITLE}>
              <EyeOff className={ICON} aria-hidden />
              Je ne vois pas un module
            </h3>
            <p>
              Chaque application n&apos;ouvre que son module, et seulement si votre responsable vous en a donné
              l&apos;accès.
            </p>
          </div>
          <div className={QUESTION}>
            <h3 id="supprimer-mon-compte" className={`${TITLE} scroll-mt-6`}>
              <UserX className={ICON} aria-hidden />
              Supprimer mon compte et mes données
            </h3>
            <ul>
              <li>
                Salarié : ouvrez Mon compte, puis « Supprimer mon compte » tout en bas. Votre accès s&apos;arrête
                aussitôt. Téléchargez d&apos;abord vos bulletins et vos contrats.
              </li>
              <li>
                Propriétaire du restaurant : ouvrez Réglages › Journal et données › Fermer le compte du restaurant.
              </li>
              <li>Vous n&apos;arrivez plus à vous connecter : écrivez-nous.</li>
            </ul>
            <p>
              Le détail de ce qui est effacé ou gardé est dans la{" "}
              <Link href="/confidentialite" className="text-accent hover:underline">
                politique de confidentialité
              </Link>
              .
            </p>
          </div>
        </div>
      </section>
      <section className={CARD}>
        <h2>Les applications ALTAIR</h2>
        <ul className="mt-3 grid gap-4 sm:grid-cols-2">
          {STORE_APPS.map((a) => (
            <li key={a.code} className="!ml-0 flex !list-none items-start gap-3">
              <Img src={storeAppIcon(a.code)} alt="" width={44} height={44} className="h-11 w-11 shrink-0 rounded-xl" />
              <span className="min-w-0 text-body leading-snug">
                <strong className="block">{a.storeName}</strong>
                <span className="text-muted">{a.summary}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4">Sans achat intégré ni publicité. Elles fonctionnent sur iPhone, iPad et Android.</p>
        {/* Audit 60 métiers A-27 (v0.552) : nom du compte développeur affiché par les stores. */}
        <p data-store-publisher>
          Sur l&apos;App Store et Google Play, l&apos;éditeur affiché est « KLENCIO » et le vendeur AJM : c&apos;est le
          compte développeur de la société AJM, qui édite ALTAIR. Ce sont bien les applications officielles.
        </p>
        <p className="text-meta">
          Éditeur : {e.name}, <Value v={e.address} what="adresse du siège" />
        </p>
      </section>
    </LegalPage>
  );
}
