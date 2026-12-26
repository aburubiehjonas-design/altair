import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { DomainError } from "@/lib/errors";
import { erreurDuJournal } from "@/lib/log";
import { masquerEcran, masquerTexte, PREFIXES_A_JETON } from "@/lib/monitoring/masquer";
import { fichierConstruit, fichierSource, lirePile, pileSentry } from "@/lib/monitoring/pile";
import {
  autoriser,
  construireEvenement,
  estAttendue,
  estBruitNavigateur,
  MAX_PAR_ERREUR,
  MAX_PAR_JOUR,
  sentryActif,
} from "@/lib/monitoring/sentry";

// Suivi des erreurs (Sentry, v0.840.1, ADR-389) : ce qui part suffit à corriger, jamais à reconnaître une personne.
describe("masquage avant l'envoi", () => {
  it("valeurs SQL, e-mails, numéros, adresses, identifiants et textes cités", () => {
    const t = masquerTexte(
      'Failed query: insert into "employees" ("first_name") values ($1)\nparams: Jean,Dupont,jean@mail.fr\n0612345678',
    );
    expect(t).toContain("params: <masqués>");
    expect(t).not.toMatch(/Jean|Dupont|mail\.fr|0612/);
    expect(masquerTexte("Envoi à lea.martin@resto.fr refusé (06 12 34 56 78)")).toBe(
      "Envoi à <e-mail> refusé (<nombre>)",
    );
    expect(masquerTexte("Lecture de https://x.fr/ouvrir/abc?jeton=secret impossible")).toBe(
      "Lecture de <adresse> impossible",
    );
    expect(masquerTexte("Salarié « Léa Martin » introuvable, client 'Paul Roy'")).toBe(
      "Salarié <texte> introuvable, client <texte>",
    );
    expect(masquerTexte("Ligne 3f2a1c4e-1111-4222-8333-944455566677")).toBe("Ligne <id>");
    expect(masquerTexte("IBAN FR7630006000011234567890189")).not.toMatch(/3000/);
    expect(masquerTexte("Jeton abcDEF0123456789abcDEF0123")).toBe("Jeton <jeton>");
    expect(masquerTexte(`Unexpected token 'J', "Jean Dupon"... is not valid JSON`, "SyntaxError")).not.toMatch(/Jean/);
  });

  it("garde ce qui sert à corriger : noms de code, contraintes, phrases avec apostrophes", () => {
    expect(masquerTexte("Cannot read properties of undefined (reading 'total')", "TypeError")).toContain("'total'");
    expect(masquerTexte('duplicate key value violates unique constraint "users_email_key"')).toContain(
      "users_email_key",
    );
    expect(masquerTexte("L'envoi d'un e-mail a échoué")).toBe("L'envoi d'un e-mail a échoué");
  });

  it("chaque page publique à jeton ou au nom d'un restaurant est masquée", () => {
    expect(masquerEcran("/restaurant/chez-lea?x=1")).toBe("/restaurant/:jeton");
    expect(masquerEcran("/reserver/abc/bouton/2")).toBe("/reserver/:jeton/bouton/2");
    expect(masquerEcran("/rh/salaries/:id")).toBe("/rh/salaries/:id");
    // Pages publiques sans donnée : contenus du site, choix d'une appli. /api : jamais un écran.
    const connues = new Set<string>([...PREFIXES_A_JETON, "decouvrir", "appli", "api", "(app)", "mon-planning"]);
    const dynamique = (d: string): boolean =>
      readdirSync(d).some((f) => {
        const p = path.join(d, f);
        return statSync(p).isDirectory() && (f.startsWith("[") || dynamique(p));
      });
    const oubliees = readdirSync("src/app").filter(
      (f) => statSync(path.join("src/app", f)).isDirectory() && !connues.has(f) && dynamique(path.join("src/app", f)),
    );
    expect(oubliees).toEqual([]);
  });
});

describe("activation", () => {
  it("rien ne part avant la date annoncée aux restaurants, même avec la clé", () => {
    const avant = process.env.SENTRY_DSN;
    try {
      process.env.SENTRY_DSN = "https://cle@o1.ingest.de.sentry.io/1";
      expect(sentryActif(Date.parse("2027-01-21T22:59:59Z"))).toBe(false);
      expect(sentryActif(Date.parse("2027-01-21T23:00:00Z"))).toBe(true);
      delete process.env.SENTRY_DSN;
      expect(sentryActif(Date.parse("2027-02-01T00:00:00Z"))).toBe(false);
    } finally {
      if (avant === undefined) delete process.env.SENTRY_DSN;
      else process.env.SENTRY_DSN = avant;
    }
  });
});

describe("événement envoyé", () => {
  it("liste fermée de champs : ni compte, ni requête, ni adresse IP", () => {
    const base = Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), {
      code: "23505",
      constraint: "users_email_key",
      detail: "Key (email)=(lea@resto.fr) already exists.",
    });
    const e = new Error("Failed query: insert…\nparams: lea@resto.fr", { cause: base });
    const ev = construireEvenement(e, {
      origine: "serveur",
      ecran: "/(app)/rh/salaries/[id]/page",
      action: "POST action",
      userAgent: "Mozilla/5.0 (iPhone) AltairApp/haccp AltairAppVersion/0.705.0",
    });
    expect(Object.keys(ev).sort()).toEqual(["exception", "level", "platform", "tags", "transaction"]);
    expect(ev.tags).toEqual({
      origine: "serveur",
      action: "POST action",
      systeme: "iOS",
      appli: "haccp",
      version_appli: "0.705.0",
    });
    // La cause d'abord, l'erreur principale en dernier.
    expect(ev.exception!.values!.map((v) => v.value)).toEqual([
      'duplicate key value violates unique constraint "users_email_key" [23505 users_email_key]',
      "Failed query: insert… params: <masqués>",
    ]);
    expect(JSON.stringify(ev)).not.toContain("resto.fr");
  });

  it("refus attendus, redirections et bruit du navigateur écartés", () => {
    expect(estAttendue(new DomainError("Fournisseur introuvable."))).toBe(true);
    expect(estAttendue(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;replace;/login" }))).toBe(true);
    expect(estAttendue(new Error("panne"))).toBe(false);
    const n = (message: string, name = "Error", stack = "") => estBruitNavigateur({ name, message, stack });
    expect(n("Load failed", "TypeError")).toBe(true);
    expect(n("Uncaught (in promise) Failed to fetch", "TypeError")).toBe(true);
    expect(n("x", "Error", "at f (chrome-extension://abc/x.js:1:2)")).toBe(true);
    expect(n("x", "Error", "f@safari-web-extension://abc/x.js:1:2")).toBe(true);
    expect(n("Loading chunk 12 failed.", "ChunkLoadError")).toBe(true);
    expect(n("x is undefined", "TypeError")).toBe(false);
  });

  it("plafonds par jour : même erreur, puis total, budgets séparés", () => {
    const t = Date.parse("2030-01-01T10:00:00Z");
    const passe = (cle: string, s: "serveur" | "navigateur", at = t) => autoriser(cle, s, at);
    expect(Array.from({ length: MAX_PAR_ERREUR + 2 }, () => passe("a", "navigateur")).filter(Boolean)).toHaveLength(
      MAX_PAR_ERREUR,
    );
    let n = MAX_PAR_ERREUR;
    for (let i = 0; i < 200; i++) if (passe(`n${i}`, "navigateur")) n++;
    expect(n).toBe(MAX_PAR_JOUR.navigateur);
    expect(passe("s", "serveur")).toBe(true);
    expect(passe("a", "navigateur", t + 86_400_000)).toBe(true);
    // 2 copies du serveur, 31 jours : sous les 5 000 erreurs par mois de l'offre gratuite.
    expect((MAX_PAR_JOUR.serveur + MAX_PAR_JOUR.navigateur) * 2 * 31).toBeLessThan(5_000);
  });
});

describe("pile ramenée au code source", () => {
  it("lit Chrome, Node, Safari et Firefox", () => {
    expect(
      lirePile(
        [
          "TypeError: x",
          "    at f (https://altair.paris/_next/static/chunks/0-a.js:1:500)",
          "    at async /app/.next/server/chunks/ssr/b.js:2:7",
          "g@https://altair.paris/_next/static/chunks/c.js:3:9",
          "@https://altair.paris/avis/secret:1:1",
        ].join("\n"),
      ).map((l) => [l.fonction, l.ligne, l.colonne]),
    ).toEqual([
      ["f", 1, 500],
      [undefined, 2, 7],
      ["g", 3, 9],
      [undefined, 1, 1],
    ]);
    expect(fichierConstruit("https://altair.paris/_next/static/chunks/0-a.js?dpl=1")).toBe("static/chunks/0-a.js");
    expect(fichierConstruit("file:///app/.next/server/chunks/ssr/%5Broot%5D_x.js")).toBe(
      "server/chunks/ssr/[root]_x.js",
    );
    expect(fichierConstruit("https://x/_next/static/../../../etc/x.js")).toBeNull();
    expect(fichierSource("turbopack:///[project]/src/app/%28app%29/x.tsx")).toBe("src/app/(app)/x.tsx");
    expect(fichierSource("../../../../src/lib/x.ts")).toBe("src/lib/x.ts");
  });

  it("avec une carte : fichier et ligne du dépôt ; sans carte : position compactée, jamais l'adresse d'une page", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cartes-"));
    mkdirSync(path.join(dir, "static/chunks"), { recursive: true });
    // Une seule correspondance : colonne 0 → src/lib/x.ts ligne 3, colonne 2.
    const carte = { version: 3, sources: ["turbopack:///[project]/src/lib/x.ts"], names: [], mappings: "AAEE" };
    writeFileSync(path.join(dir, "static/chunks/t.js.map.gz"), gzipSync(JSON.stringify(carte)));
    process.env.ALTAIR_CARTES_DIR = dir;
    const pile = pileSentry(
      "Error: x\n    at f (https://a.fr/_next/static/chunks/t.js:1:9)\n    at https://a.fr/avis/secret:1:1",
    );
    delete process.env.ALTAIR_CARTES_DIR;
    expect(pile).toEqual([
      { filename: "<page>", function: "?", lineno: 1, colno: 1, in_app: false },
      { filename: "src/lib/x.ts", function: "f", lineno: 3, colno: 3, in_app: true },
    ]);
  });
});

describe("branchements", () => {
  it("le journal donne la première erreur et son module", () => {
    const e = new Error("x");
    expect(erreurDuJournal(["[pennylane] sync", "clients", e])).toEqual({ erreur: e, module: "pennylane" });
    expect(erreurDuJournal(["[pennylane] sans erreur"])).toBeNull();
  });

  it("déploiement : la 29e ligne envoyée par la CI est l'adresse Sentry, et l'application la reçoit", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const envoi = ci.slice(ci.indexOf("printf '%s\\n%s\\n%s"), ci.indexOf("| ssh -i"));
    const valeurs = envoi.slice(envoi.indexOf("' ") + 2).match(/"(?:\$\([^)]*\)|[^"])*"/g)!;
    expect(envoi.slice(0, envoi.indexOf("' ")).match(/%s/g)).toHaveLength(valeurs.length);
    expect(valeurs[28]).toMatch(/^"\$\(printf '%s' "\$SENTRY_DSN" \| tr -d [^)]+\)"$/);
    const deploy = readFileSync("deploy/deploy.sh", "utf8");
    expect(deploy).toContain(`SENTRY=$(printf '%s\\n' "$STDIN_DATA" | sed -n 29p)`);
    expect(readFileSync("deploy/docker-compose.prod.yml", "utf8")).toContain("SENTRY_DSN: ${SENTRY_DSN:-}");
  });

  it("aucune adresse d'envoi Sentry dans le dépôt (public)", () => {
    for (const f of ["src/lib/monitoring/sentry.ts", "deploy/deploy.sh", ".github/workflows/ci.yml", "Dockerfile"])
      expect(readFileSync(f, "utf8")).not.toMatch(/https:\/\/[0-9a-f]{32}@/);
  });
});
