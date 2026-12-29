/**
 * Serveur d'envoi de Gmail (smtp.gmail.com:465) : connexion, durée au plus d'un envoi, et sens de ses refus. Aucune lecture en base :
 * la file est dans services/core/mail-envoi.ts, les réglages de la boîte dans services/core/mail.ts.
 *
 * ALTAIR_MAIL_TRANSPORT=log (tests, e2e, poste de développement) : aucun envoi réseau, le message est seulement construit.
 */
import nodemailer, { type SendMailOptions, type Transporter } from "nodemailer";
import { dansLaDuree } from "@/lib/mail/duree-totale";
import { ADDRESS_REFUSED, MESSAGE_BLOCKED } from "@/lib/mail/refus";

export const logTransport = () => process.env.ALTAIR_MAIL_TRANSPORT === "log";

export function transporter(user: string, pass: string): Transporter {
  if (logTransport()) return nodemailer.createTransport({ jsonTransport: true });
  return nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

/** Durée d'un envoi au plus, pièces jointes comprises : un serveur trop lent ne retient pas les e-mails des autres. */
const SEND_MS = 3 * 60_000;
export const envoyer = (t: Transporter, mail: SendMailOptions) => dansLaDuree(SEND_MS, () => t.sendMail(mail));

/** Mode « log » (tests, e2e) : ces adresses de destinataires simulent chacune un refus de Gmail. */
const REFUS_SIMULES: Record<string, () => Error> = {
  "@boite-injoignable.invalid": () => Object.assign(new Error("simulé"), { code: "ETIMEDOUT", command: "CONN" }),
  "@refus-temporaire.invalid": () => Object.assign(new Error("simulé"), { responseCode: 421 }),
  "@boite-refusee.invalid": () => Object.assign(new Error("simulé"), { code: "EAUTH" }),
  // Les deux refus 550 de Gmail : adresse qui n'existe pas, limite du jour.
  "@refus-definitif.invalid": () => Object.assign(new Error("550 5.1.1 simulé"), { responseCode: 550 }),
  "@message-bloque.invalid": () => Object.assign(new Error("550-5.7.1 likely unsolicited mail"), { responseCode: 550 }),
  "@limite-du-jour.invalid": () =>
    Object.assign(new Error("550 5.4.5 Daily user sending limit exceeded"), { responseCode: 550 }),
};
export function refusSimule(to: string): void {
  if (!logTransport()) return;
  const refus = Object.keys(REFUS_SIMULES).find((fin) => to.endsWith(fin));
  if (refus) throw REFUS_SIMULES[refus]!();
}

/** Ouvre la boîte (identification seule, aucun e-mail). Lève l'erreur de Gmail. */
export async function checkLogin(user: string, pass: string): Promise<Transporter> {
  const t = transporter(user, pass);
  if (!logTransport()) await dansLaDuree(SEND_MS, () => t.verify());
  // Mode « log » (tests, e2e) : adresses qui simulent un refus d'identification et un serveur injoignable.
  else if (user.endsWith("@refus-identification.invalid")) throw Object.assign(new Error("simulé"), { code: "EAUTH" });
  else if (user.endsWith("@injoignable.invalid")) throw Object.assign(new Error("simulé"), { code: "ETIMEDOUT" });
  return t;
}

/** Erreur qui passe toute seule : réseau, limite du jour, ralentissement demandé par Gmail. */
export const isPassing = (e: unknown) =>
  isDailyQuota(e) ||
  ["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes((e as SmtpError).code ?? "") ||
  [421, 454].includes((e as SmtpError).responseCode ?? 0);

export type SmtpError = { code?: string; command?: string; responseCode?: number; message?: string };

/**
 * Le serveur d'envoi ne répond pas du tout (panne de Gmail ou du réseau), et non pour ce seul e-mail : la connexion est refaite
 * à vide pour le savoir. L'essai n'est alors pas compté : une panne de plus de cinq heures perdait tous les e-mails (C16-186).
 */
export async function boxUnreachable(t: Transporter, e: unknown, to: string): Promise<boolean> {
  const err = e as SmtpError;
  if (err.command !== "CONN" || !["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"].includes(err.code ?? "")) return false;
  if (logTransport()) return to.endsWith("@boite-injoignable.invalid");
  try {
    await dansLaDuree(SEND_MS, () => t.verify());
    return false;
  } catch (again) {
    return isPassing(again);
  }
}

/** Mot de passe d'application refusé par Google : la boîte est à relier, aucun e-mail n'est en cause. */
export const isLoginRefused = (e: unknown) =>
  (e as SmtpError).code === "EAUTH" || [534, 535].includes((e as SmtpError).responseCode ?? 0);

/** Limite d'envoi du jour de la boîte Gmail atteinte : code 550 lui aussi, mais « 5.4.5 », et l'e-mail peut repartir plus tard. */
export const isDailyQuota = (e: unknown) =>
  /\b5\.4\.5\b|daily (user )?sending (limit|quota)/i.test((e as SmtpError).message ?? "");

/** Refus définitif de l'adresse ou du message : inutile de réessayer quatre fois. */
export const isPermanentRefusal = (e: unknown) =>
  [550, 551, 553].includes((e as SmtpError).responseCode ?? 0) && !isDailyQuota(e);

export function explain(e: unknown): string {
  const err = e as SmtpError;
  if (isDailyQuota(e)) return "Limite d'envoi du jour de Gmail atteinte : l'e-mail repart automatiquement plus tard.";
  if (isLoginRefused(e))
    return "Gmail refuse l'identification : vérifiez l'adresse et le mot de passe d'application (validation en deux étapes activée sur le compte Google).";
  if (err.code === "ECONNECTION" || err.code === "ETIMEDOUT" || err.code === "ESOCKET" || err.code === "EDNS")
    return "Impossible de joindre le serveur de Gmail depuis ALTAIR pour l'instant.";
  if (isPermanentRefusal(e)) return /\b5\.7\.\d+\b/.test(err.message ?? "") ? MESSAGE_BLOCKED : ADDRESS_REFUSED;
  if (err.responseCode === 421 || err.responseCode === 454)
    return "Gmail limite temporairement les envois : nouvel essai plus tard.";
  return (err.message ?? "Erreur inconnue").slice(0, 300);
}
