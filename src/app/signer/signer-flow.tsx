"use client";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/components/ui/toast";
import { hideUrlToken, useUrlToken } from "@/lib/react/use-url-token";
import {
  refuseAction,
  sendCodeAction,
  signAction,
  signatureInfoAction,
  type ClientLocator,
  type SignState,
} from "./actions";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { estCoupureReseau, sansCoupure, selonPanne } from "@/lib/web/coupure-reseau";
import { SignaturePad } from "@/components/ui/signature-pad";
import { dateFr } from "@/lib/format/premier-du-mois";

type Info = NonNullable<Awaited<ReturnType<typeof signatureInfoAction>>>;
const IDLE: SignState = { status: "idle", message: null };

/** Parcours de signature : lire le document, recevoir le code par e-mail, saisir le code et son nom, consentir. */
export function SignerFlow({ id }: { id?: string }) {
  const token = useUrlToken();
  const loc: ClientLocator | null = id ? { id } : token ? { token } : null;
  const [loaded, setInfo] = useState<Info | null | undefined>(undefined);
  const info = !id && token === null ? null : loaded;
  // Le jeton est retiré de l'adresse : recharger la page le perdrait, donc une coupure propose de réessayer sur place.
  const [offline, setOffline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id && !token) return;
    if (!id) hideUrlToken();
    signatureInfoAction(id ? { id } : { token: token! }).then(setInfo, () => setOffline(true));
  }, [id, token, attempt]);
  const [code, setCode] = useState<SignState>(IDLE);
  const [codePending, startCode] = useTransition();
  const [signed, sign, signing] = useActionState(sansCoupure(signAction.bind(null, loc ?? { id: "" })), IDLE);
  const signSubmit = useKeptSubmit(signed, sign);
  const [refused, refuse, refusing] = useActionState(sansCoupure(refuseAction.bind(null, loc ?? { id: "" })), IDLE);
  const refuseSubmit = useKeptSubmit(refused, refuse);
  const [showRefuse, setShowRefuse] = useState(false);
  // Dans Mon espace, la page autour change aussi : « Je signe avec ma signature » et le nombre de documents à signer
  // restaient après un refus ou une signature par code.
  const router = useRouter();
  const done = signed.status === "success" ? signed.message : refused.status === "success" ? refused.message : null;
  useEffect(() => {
    if (!id || !done) return;
    showToast(done);
    router.refresh();
  }, [id, done, router]);

  // Refusé par le serveur : le document a pu être annulé, ou signé sur un autre appareil. L'écran relit son état au lieu de
  // laisser remplir un formulaire qui ne passera plus.
  const failed = signed.status === "error" ? signed : refused.status === "error" ? refused : null;
  useEffect(() => {
    if (!failed || (!id && !token)) return;
    signatureInfoAction(id ? { id } : { token: token! }).then(
      (now) => {
        if (now?.status === "en_attente") return;
        setInfo(now);
        // Dans Mon espace, « Je signe avec ma signature » au-dessus disparaît aussi.
        if (id) router.refresh();
      },
      () => undefined,
    );
  }, [failed, id, token, router]);

  if (info === undefined && offline)
    return (
      <div className="space-y-3" data-signer-offline>
        <Alert tone="warning" title="Le document n'a pas pu s'ouvrir. Vérifiez le réseau, puis réessayez." />
        <Button
          type="button"
          className="w-full"
          onClick={() => {
            setOffline(false);
            setAttempt((n) => n + 1);
          }}
        >
          Réessayer
        </Button>
      </div>
    );
  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Vérification du lien…
      </p>
    );
  if (!info || !loc)
    return (
      <p role="alert" className="text-sm text-muted">
        Ce lien n&apos;est plus valable. Demandez-en un nouveau à votre responsable.
      </p>
    );
  const hidden =
    "token" in loc ? (
      <input type="hidden" name="token" value={loc.token} />
    ) : (
      <input type="hidden" name="id" value={loc.id} />
    );
  const docButton = (label: string, dl = false) => (
    <form method="post" action="/signer/document" target={dl ? undefined : "_blank"}>
      {hidden}
      {dl && <input type="hidden" name="dl" value="1" />}
      <button
        type="submit"
        className="inline-flex min-h-11 w-full items-center justify-center rounded-btn border border-border px-4 py-1 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      >
        {label}
      </button>
    </form>
  );
  const isSigned = info.status === "signe" || signed.status === "success";

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent">{info.organization}</p>
        <h2 className="mt-1.5 text-lead font-bold leading-snug text-fg">{info.title}</h2>
        <p className="mt-1 text-sm text-muted">
          Signataire : {info.fullName} · {info.email}
        </p>
      </div>

      {isSigned ? (
        <>
          <Alert
            tone="success"
            title={
              signed.message ??
              `Document signé${info.signedAt ? ` le ${dateFr({ timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" }).format(new Date(info.signedAt))}` : ""}.`
            }
          />
          {info.copyClosed ? (
            <p className="text-sm text-muted">
              Ce lien ne donne plus le document. Votre exemplaire signé vous a été envoyé par e-mail ; il est aussi dans
              Mon espace, si vous y avez accès.
            </p>
          ) : (
            docButton("Télécharger mon exemplaire signé", true)
          )}
        </>
      ) : refused.status === "success" || info.status === "refuse" ? (
        <Alert tone="info" title={refused.message ?? "Vous avez refusé de signer ce document."} />
      ) : info.status !== "en_attente" ? (
        <Alert
          tone="warning"
          title={
            info.status === "expire"
              ? "Ce lien a expiré. Demandez-en un nouveau à votre responsable."
              : "Cette demande de signature a été annulée."
          }
        />
      ) : (
        <>
          <section>
            <p className="mb-2 text-sm font-semibold text-fg">1. Lisez le document</p>
            {docButton("Ouvrir le document (PDF)")}
          </section>
          <section>
            <p className="mb-2 text-sm font-semibold text-fg">2. Recevez votre code de signature par e-mail</p>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={codePending}
              onClick={() =>
                startCode(async () =>
                  setCode(
                    await sendCodeAction(loc).catch((e: unknown): SignState => {
                      if (!estCoupureReseau(e)) throw e;
                      return {
                        status: "error",
                        message: selonPanne(e, "Pas de connexion : le code n'est pas parti. Réessayez."),
                      };
                    }),
                  ),
                )
              }
            >
              {codePending
                ? "Envoi…"
                : code.status === "success" || info.codeSent
                  ? "Renvoyer un code"
                  : "Recevoir mon code"}
            </Button>
            {code.message && (
              <div className="mt-2">
                <Alert tone={code.status === "success" ? "success" : "danger"} title={code.message} />
              </div>
            )}
          </section>
          <form action={sign} onSubmit={signSubmit} className="space-y-3">
            <p className="text-sm font-semibold text-fg">3. Signez</p>
            <div>
              <Label htmlFor="sg-code" required>
                Code reçu (6 chiffres)
              </Label>
              <Input
                id="sg-code"
                name="code"
                inputMode="numeric"
                pattern="\s*\d{3}[\s\-]?\d{3}\s*"
                maxLength={12}
                required
                autoComplete="one-time-code"
              />
            </div>
            <SignaturePad name="drawing" label="Tracez votre signature (recommandé)" />
            <div>
              <Label htmlFor="sg-name" required>
                Vos prénom et nom
              </Label>
              <Input id="sg-name" name="typedName" required placeholder={info.fullName} autoComplete="name" />
            </div>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="consent" required className="mt-1" />
              <span>
                J&apos;ai lu le document. Lu et approuvé : je le signe électroniquement et j&apos;accepte que cette
                signature ait la même valeur qu&apos;une signature manuscrite.
              </span>
            </label>
            {signed.status === "error" && <Alert tone="danger" title={signed.message ?? "Erreur"} />}
            <Button type="submit" className="w-full" disabled={signing}>
              {signing ? "Signature…" : "Signer le document"}
            </Button>
          </form>
          <div className="border-t border-border pt-4">
            {!showRefuse ? (
              <button
                type="button"
                className="-my-2 inline-flex min-h-11 items-center text-sm text-muted underline hover:text-fg"
                onClick={() => setShowRefuse(true)}
              >
                Je ne souhaite pas signer
              </button>
            ) : (
              <form action={refuse} onSubmit={refuseSubmit} className="space-y-2">
                <Label htmlFor="sg-note">Motif (facultatif, transmis à votre responsable)</Label>
                <Input id="sg-note" name="note" maxLength={500} />
                {refused.status === "error" && <Alert tone="danger" title={refused.message ?? "Erreur"} />}
                <Button type="submit" variant="secondary" disabled={refusing}>
                  {refusing ? "…" : "Refuser de signer"}
                </Button>
              </form>
            )}
          </div>
        </>
      )}
    </div>
  );
}
