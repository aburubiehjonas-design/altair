import type { Metadata } from "next";
import Link from "next/link";
import {
  AppWindow,
  ChevronDown,
  EyeOff,
  KeyRound,
  LifeBuoy,
  LogIn,
  Mail,
  Phone,
  Smartphone,
  UserX,
  WifiOff,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { LegalPage, Value } from "@/components/legal/legal-page";
import { sitePageMeta } from "@/lib/site/social";
import { EDITOR } from "@/lib/site/legal";
import { formatPhone, telHref } from "@/lib/contact";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { storeAppIcon } from "@/components/site/stores";
import { Img } from "@/components/ui/img";

export const metadata: Metadata = sitePageMeta({
  title: "Assistance",
  description:
    "Aide et contact ALTAIR : connexion, mot de passe oublié, applications HACCP, Planning, Pointeuse, Commande et Marketing, suppression du compte et des données.",
  path: "/assistance",
});

const CARD = "rounded-[var(--radius-card)] border border-border bg-surface p-4 sm:p-6";
const CONTACT_LINK = "flex min-h-14 items-center gap-3 rounded-btn px-4 py-2.5";

/** Le message est déjà commencé : il ne reste qu'à compléter (tour 235). */
const MAIL_BODY = [
  "Nom du restaurant : ",
  "Application ou page concernée : ",
  "Appareil (iPhone, iPad, Android, ordinateur) : ",
  "Ce qui se passe : ",
  "",
].join("\r\n");

/** Une question, sa réponse au toucher : on vient ici avec une seule question (tour 235). */
function Question({
  icon: Icon,
  title,
  id,
  open,
  children,
}: {
  icon: LucideIcon;
  title: string;
  id?: string;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details id={id} open={open} className="group scroll-mt-6" data-support-question>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-[8px] py-2 [&::-webkit-details-marker]:hidden">
        <Icon className="h-[18px] w-[18px] shrink-0 text-accent" aria-hidden />
        <h3 className="min-w-0 flex-1 font-semibold">{title}</h3>
        <ChevronDown
          className="h-[16px] w-[16px] shrink-0 text-muted transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}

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
    <LegalPage title="Assistance" dated={false} sheet={false}>
      <section data-support-contact className={CARD}>
        <h2>Nous contacter</h2>
        <p>
          Une question, un problème dans une application ou sur le site : écrivez-nous, nous vous répondons par e-mail.
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {mail ? (
            <a
              href={`mailto:${mail}?subject=${encodeURIComponent("Assistance ALTAIR")}&body=${encodeURIComponent(MAIL_BODY)}`}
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
        <p data-support-aide>
          <LifeBuoy className="mr-1.5 inline h-4.5 w-4.5 align-text-bottom text-accent" aria-hidden />
          Vous avez un compte ? La réponse est souvent déjà dans{" "}
          <Link href="/aide" className="text-accent hover:underline">
            l&apos;aide d&apos;ALTAIR
          </Link>
          , jour et nuit.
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
          <Question icon={LogIn} title="Comment me connecter ?">
            <p>
              Avec l&apos;e-mail (ou le nom d&apos;utilisateur) et le mot de passe de votre compte ALTAIR. Salarié :
              votre responsable vous donne vos identifiants, ou un code pour relier l&apos;appareil du restaurant
              (HACCP, Pointeuse, Commande).
            </p>
          </Question>
          <Question icon={KeyRound} title="J'ai oublié mon mot de passe">
            <p>
              Demandez un lien sur la page{" "}
              <Link href="/mot-de-passe-oublie" className="text-accent hover:underline">
                Mot de passe oublié
              </Link>{" "}
              : il arrive par e-mail et reste valable une heure. Rien reçu ? Regardez les indésirables, ou demandez un
              lien à votre responsable : il le crée depuis Équipe et accès.
            </p>
          </Question>
          <Question icon={WifiOff} title="L'application affiche « Pas de connexion »">
            <p>
              Vérifiez le Wi-Fi ou les données mobiles : la page revient dès que la connexion est rétablie. Les relevés
              HACCP et les pointages faits sans réseau restent sur l&apos;appareil, puis partent tout seuls.
            </p>
          </Question>
          <Question icon={EyeOff} title="Je ne vois pas un module">
            <p>
              Chaque application n&apos;ouvre que son module, et seulement si votre responsable vous en a donné
              l&apos;accès.
            </p>
          </Question>
          <Question icon={AppWindow} title="L'application reste blanche ou ne s'ouvre plus">
            <p>
              Fermez-la complètement, puis rouvrez-la. Rien ne change ? Vérifiez dans l&apos;App Store ou Google Play
              s&apos;il y a une mise à jour, puis éteignez et rallumez l&apos;appareil. Ce qui était enregistré reste
              dans ALTAIR.
            </p>
          </Question>
          <Question icon={Smartphone} title="Un téléphone ou une tablette est perdu ou volé">
            <p>
              Votre téléphone : sur un autre appareil, ouvrez Mon compte › Appareils connectés, touchez « Déconnecter
              tous les autres appareils », puis changez votre mot de passe. La tablette du restaurant : le responsable
              la retire dans la page « Tablettes et téléphones » du module. Vous n&apos;y arrivez pas ? Appelez-nous.
            </p>
          </Question>
          <Question icon={UserX} title="Supprimer mon compte et mes données" id="supprimer-mon-compte" open>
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
          </Question>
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
