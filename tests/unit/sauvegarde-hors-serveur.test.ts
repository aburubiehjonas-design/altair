import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// Audit du 26/12/2026 (C13-190, C13-191) : les vrais scripts sont joués, seul Docker est remplacé. Chaque programme extérieur
// note sa ligne de commande : aucun secret ne doit y passer.
const dir = mkdtempSync(path.join(tmpdir(), "altair-hors-serveur-"));
const serveur = path.join(dir, "serveur");
const bin = path.join(dir, "bin");
const lignes = path.join(dir, "lignes.txt");
const env = {
  ...process.env,
  PATH: `${bin}:${process.env.PATH}`,
  LIGNES: lignes,
  DISTANT: path.join(dir, "distant.tar"),
  DOCKER_HOST: "essai",
};
const cle = path.join(dir, "privee.pem");
const SECRETS = { acces: "ACCESfictif0123456789", secret: "SECRETfictif0123456789", coffre: "a".repeat(64) };
const CONTENU = "contenu fictif de la base\n".repeat(500);

const programme = (nom: string, corps: string) => {
  writeFileSync(path.join(bin, nom), `#!/usr/bin/env bash\nprintf '%s\\n' "${nom} $*" >> "$LIGNES"\n${corps}\n`);
  chmodSync(path.join(bin, nom), 0o755);
};
const dechiffrer = (archive: string, sortie: string, ...options: string[]) =>
  spawnSync("bash", [path.resolve("deploy/backup-decrypt.sh"), ...options, archive, cle, sortie], {
    env,
    encoding: "utf8",
  });
/** Une copie de l'archive reçue, ouverte, changée puis refermée. */
const archiveChangee = (nom: string, change: (d: string) => void) => {
  const d = path.join(dir, nom);
  mkdirSync(d);
  execFileSync("tar", ["-C", d, "-xf", env.DISTANT]);
  change(d);
  const archive = path.join(dir, `${nom}.tar`);
  execFileSync("tar", ["-C", d, "-cf", archive, ...readdirSync(d)]);
  return archive;
};

beforeAll(() => {
  mkdirSync(serveur);
  mkdirSync(bin);
  for (const nom of ["openssl", "sed", "awk"]) {
    const vrai = execFileSync("bash", ["-c", `command -v ${nom}`], { encoding: "utf8" }).trim();
    programme(nom, `exec ${vrai} "$@"`);
  }
  programme(
    "docker",
    `case "$*" in
  run*copyto*) for a in "$@"; do case "$a" in /data/*) cp "backups/\${a#/data/}" "$DISTANT" ;; esac; done
    [ "$RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID$RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY" = "${SECRETS.acces}${SECRETS.secret}" ] ;;
  run*) ;;
  *pg_dump*) cat "$CONTENU_BASE" ;;
  *pg_restore*) cat > /dev/null ;;
  *) echo non ;;
esac`,
  );
  writeFileSync(path.join(dir, "base"), CONTENU);
  execFileSync("openssl", ["genrsa", "-out", cle, "2048"], { stdio: "ignore" });
  execFileSync("openssl", ["rsa", "-in", cle, "-pubout", "-out", path.join(serveur, "backup-public.pem")], {
    stdio: "ignore",
  });
  copyFileSync("deploy/backup.sh", path.join(serveur, "backup.sh"));
  writeFileSync(
    path.join(serveur, ".env"),
    `ALTAIR_ENCRYPTION_KEY=${SECRETS.coffre}\nBACKUP_REMOTE_TYPE=Other\nBACKUP_REMOTE_BUCKET=essai\nBACKUP_REMOTE_ACCESS_KEY=${SECRETS.acces}\nBACKUP_REMOTE_SECRET_KEY=${SECRETS.secret}\n`,
  );
  writeFileSync(lignes, "");
  execFileSync("bash", [path.join(serveur, "backup.sh"), "manual"], {
    env: { ...env, CONTENU_BASE: path.join(dir, "base") },
    stdio: "pipe",
  });
});

describe("copie chiffrée hors serveur", () => {
  it("se déchiffre à l'identique, base et réglages", () => {
    const r = dechiffrer(env.DISTANT, path.join(dir, "bon"));
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(readFileSync(path.join(dir, "bon/base.dump"), "utf8")).toBe(CONTENU);
    expect(readFileSync(path.join(dir, "bon/env"), "utf8")).toContain(SECRETS.coffre);
    expect(statSync(path.join(dir, "bon/env")).mode & 0o77).toBe(0);
  });

  it("ne montre aucun secret sur une ligne de commande, ni en chiffrant ni en déchiffrant", () => {
    const vues = readFileSync(lignes, "utf8");
    expect(vues).toContain("openssl enc -aes-256-cbc");
    expect(vues).toContain("docker run --rm");
    for (const s of Object.values(SECRETS)) expect(vues).not.toContain(s);
    // Clé propre à chaque fichier : 64 chiffres hexadécimaux, tirés au hasard par le script.
    expect(vues).not.toMatch(/[0-9a-f]{64}/);
  });

  it("garde l'empreinte d'openssl : les archives déjà envoyées restent lisibles", () => {
    const d = path.join(dir, "empreinte");
    mkdirSync(d);
    execFileSync("tar", ["-C", d, "-xf", env.DISTANT]);
    const k = execFileSync(
      "openssl",
      [
        "pkeyutl",
        "-decrypt",
        "-inkey",
        cle,
        "-pkeyopt",
        "rsa_padding_mode:oaep",
        "-pkeyopt",
        "rsa_oaep_md:sha256",
        "-in",
        path.join(d, "env.key.enc"),
      ],
      { encoding: "utf8" },
    );
    const attendue = execFileSync(
      "openssl",
      ["dgst", "-sha256", "-hmac", `altair-mac:${k}`, "-r", path.join(d, "env.enc")],
      { encoding: "utf8" },
    );
    expect(readFileSync(path.join(d, "env.mac"), "utf8").trim()).toBe(attendue.split(" ")[0]);
  });

  it("refuse une archive sans son empreinte, sauf ancienne archive annoncée", () => {
    const archive = archiveChangee("sans", (d) => rmSync(path.join(d, "base.dump.mac")));
    const r = dechiffrer(archive, path.join(dir, "sans-sortie"));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("sans empreinte");
    expect(existsSync(path.join(dir, "sans-sortie/base.dump"))).toBe(false);
    expect(dechiffrer(archive, path.join(dir, "sans-ancienne"), "--ancienne").status).toBe(0);
  });

  it("refuse une archive modifiée et n'en laisse rien", () => {
    const archive = archiveChangee("modifiee", (d) => {
      const f = path.join(d, "env.enc");
      const octets = readFileSync(f);
      octets[40]! ^= 1;
      writeFileSync(f, octets);
    });
    const r = dechiffrer(archive, path.join(dir, "modifiee-sortie"));
    expect(r.status).toBe(1);
    expect(existsSync(path.join(dir, "modifiee-sortie/base.dump"))).toBe(false);
    expect(existsSync(path.join(dir, "modifiee-sortie/env"))).toBe(false);
  });

  it("refuse une archive qui contient un raccourci ou un autre fichier, sans rien écrire ailleurs", () => {
    const cible = path.join(dir, "a-ne-pas-toucher");
    writeFileSync(cible, "intact");
    const raccourci = archiveChangee("raccourci", (d) => execFileSync("ln", ["-s", cible, path.join(d, "base.dump")]));
    const autre = archiveChangee("autre", (d) => writeFileSync(path.join(d, ".profile"), "x"));
    const deguise = archiveChangee("deguise", (d) => {
      rmSync(path.join(d, "SHA256SUMS"));
      execFileSync("ln", ["-s", cible, path.join(d, "SHA256SUMS")]);
    });
    for (const [i, a] of [raccourci, autre, deguise].entries()) {
      const r = dechiffrer(a, path.join(dir, `piege-${i}`));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain("autre chose que les fichiers d'une sauvegarde");
      expect(existsSync(path.join(dir, `piege-${i}`))).toBe(false);
    }
    expect(readFileSync(cible, "utf8")).toBe("intact");
  });

  it("n'écrit pas dans un dossier déjà rempli", () => {
    const d = path.join(dir, "rempli");
    mkdirSync(d);
    writeFileSync(path.join(d, "a-garder"), "x");
    expect(dechiffrer(env.DISTANT, d).status).toBe(1);
    expect(readdirSync(d)).toEqual(["a-garder"]);
  });
});

describe("réglages écrits à la mise en ligne", () => {
  const fonction = readFileSync("deploy/deploy.sh", "utf8").match(/^set_var\(\) \{[\s\S]*?\n\}$/m)?.[0] ?? "";
  it("remplace ou ajoute la valeur telle quelle, garde le reste et les droits, sans la montrer", () => {
    const d = path.join(dir, "reglages");
    mkdirSync(d);
    const f = path.join(d, ".env");
    writeFileSync(f, "A=1\nCLE=vieille\nCLE_2=reste\nFIN=sans retour", { mode: 0o600 });
    writeFileSync(lignes, "");
    const valeur = "valeur|avec&des\\signes/+=";
    execFileSync("bash", ["-euo", "pipefail", "-c", `${fonction}\nset_var CLE "$V"; set_var NEUVE "$V"`], {
      cwd: d,
      env: { ...env, V: valeur },
    });
    expect(readFileSync(f, "utf8")).toBe(`A=1\nCLE=${valeur}\nCLE_2=reste\nFIN=sans retour\nNEUVE=${valeur}\n`);
    expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(readdirSync(d)).toEqual([".env"]);
    expect(readFileSync(lignes, "utf8")).toBe("");
  });
});
