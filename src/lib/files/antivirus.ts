/**
 * Antivirus des fichiers reçus (K-703, audit 360° chantier 13, tour 50) : ClamAV, gratuit, dans un conteneur à part.
 * Éteint sans `ALTAIR_ANTIVIRUS_HOST` (écrit par `deploy/antivirus.sh on`) : rien ne change, rien n'est appelé.
 *
 * Le fichier passe en mémoire par le réseau interne du serveur (commande INSTREAM de clamd) et n'est écrit nulle part. Si
 * l'antivirus ne répond pas, le fichier est accepté comme avant et la supervision le signale : une réception ou un relevé
 * ne s'arrête jamais à cause de lui.
 */
import { connect } from "node:net";

export const REFUS_VIRUS =
  "Fichier refusé : l'antivirus y a trouvé un programme malveillant. Il n'est pas enregistré, choisissez-en un autre.";

export type Verdict = "eteint" | "sain" | "indisponible" | { virus: string };

/** clamd refuse au-delà (StreamMaxLength, deploy/docker-compose.prod.yml) ; le plus gros envoi d'ALTAIR est une vidéo de 100 Mo. */
const MAX_ANALYSE = 110 * 1024 * 1024;
const MORCEAU = 256 * 1024;
const DELAI_MS = 30_000;
/** Après une panne, les envois suivants n'attendent pas : nouvel essai au bout d'une minute. */
const PAUSE_MS = 60_000;
/** Analyses à la fois par processus : les autres attendent leur tour, clamd n'est jamais débordé. */
const ENSEMBLE = 4;

type Env = Record<string, string | undefined>;
const adresse = (env: Env) => {
  const host = env.ALTAIR_ANTIVIRUS_HOST?.trim();
  return host ? { host, port: Number(env.ALTAIR_ANTIVIRUS_PORT) || 3310 } : null;
};

/** Une commande clamd (forme « z » : fin par un octet nul), sa réponse sans l'octet nul. */
function demander(a: { host: string; port: number }, commande: string, corps?: Uint8Array): Promise<string> {
  return new Promise((ok, ko) => {
    const s = connect(a);
    const recu: Buffer[] = [];
    s.setTimeout(DELAI_MS, () => s.destroy(new Error("antivirus : pas de réponse")));
    const fin = setTimeout(() => s.destroy(new Error("antivirus : analyse trop longue")), DELAI_MS * 2);
    s.on("data", (d) => recu.push(d));
    s.on("error", (e) => {
      clearTimeout(fin);
      ko(e);
    });
    s.on("close", () => {
      clearTimeout(fin);
      ok(Buffer.concat(recu).toString("utf8").replace(/\0/g, "").trim());
    });
    s.on("connect", () => {
      s.write(`z${commande}\0`);
      if (!corps) return;
      const taille = (n: number) => {
        const b = Buffer.alloc(4);
        b.writeUInt32BE(n);
        return b;
      };
      for (let i = 0; i < corps.byteLength; i += MORCEAU) {
        const m = corps.subarray(i, i + MORCEAU);
        s.write(taille(m.byteLength));
        s.write(m);
      }
      s.write(taille(0));
    });
  });
}

let reprise = 0;
let enCours = 0;
const file: (() => void)[] = [];

/** Avis de l'antivirus sur un fichier entier. Ne lève jamais d'erreur. */
export async function analyser(bytes: Uint8Array, env: Env = process.env): Promise<Verdict> {
  const a = adresse(env);
  if (!a) return "eteint";
  if (!bytes.byteLength) return "sain";
  if (bytes.byteLength > MAX_ANALYSE || Date.now() < reprise) return "indisponible";
  if (enCours >= ENSEMBLE) await new Promise<void>((r) => file.push(r));
  else enCours++;
  try {
    // Tombé en panne pendant l'attente : inutile de faire attendre chacun à son tour.
    if (Date.now() < reprise) return "indisponible";
    const r = await demander(a, "INSTREAM", bytes);
    const virus = /^stream: (.+) FOUND$/.exec(r)?.[1];
    if (virus) return { virus: virus.slice(0, 120) };
    if (r === "stream: OK") return "sain";
    if (!r) throw new Error("antivirus : réponse vide");
    // Ce fichier-là n'a pas pu être lu : pas de pause, sinon il ouvrirait la porte aux suivants.
    console.warn(`[antivirus] fichier accepté sans analyse : ${r.slice(0, 80)}`);
    return "indisponible";
  } catch (e) {
    reprise = Date.now() + PAUSE_MS;
    console.warn("[antivirus] fichier accepté sans analyse", e);
    return "indisponible";
  } finally {
    const suivant = file.shift();
    if (suivant) suivant();
    else enCours--;
  }
}

/** Signatures de plus de trois jours : la mise à jour quotidienne ne passe plus. */
const VIEILLES_MS = 3 * 86_400_000;

/** Ligne « Antivirus » de la supervision ; null quand il n'est pas installé. */
export async function etatAntivirus(
  now = new Date(),
  env: Env = process.env,
): Promise<{ status: "ok" | "attention"; detail: string } | null> {
  const a = adresse(env);
  if (!a) return null;
  try {
    // « ClamAV 1.5.5/27800/Fri Dec 25 08:24:10 2026 »
    const v = /^ClamAV ([\d.]+)(?:\/\d+\/(.+))?$/.exec(await demander(a, "VERSION"));
    if (!v) throw new Error("réponse illisible");
    const du = v[2] ? new Date(`${v[2]} UTC`) : null;
    if (!du || Number.isNaN(du.getTime()) || now.getTime() - du.getTime() > VIEILLES_MS)
      return {
        status: "attention",
        detail: `En marche (ClamAV ${v[1]}), mais ses signatures ne se mettent plus à jour : les virus récents passent.`,
      };
    return { status: "ok", detail: `En marche (ClamAV ${v[1]}), signatures à jour.` };
  } catch {
    return {
      status: "attention",
      detail: "Ne répond pas : les fichiers sont acceptés sans analyse (./antivirus.sh on pour le relancer).",
    };
  }
}
