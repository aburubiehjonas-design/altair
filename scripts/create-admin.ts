/**
 * Crée un compte réel et son organisation (ex. groupe du pilote).
 * Le mot de passe est saisi dans le terminal, jamais dans un fichier ni une conversation.
 * Usage : pnpm db:create-admin
 */
import "./env";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { db, pool } from "@/lib/db/pool";
import { validatePasswordPolicy } from "@/lib/services/core/auth";
import { createFirstOwner } from "@/lib/services/account/setup";

async function askHidden(rl: ReturnType<typeof createInterface>, q: string): Promise<string> {
  const out = rl as unknown as { _writeToOutput?: (s: string) => void; output: NodeJS.WriteStream };
  const original = out._writeToOutput;
  out._writeToOutput = (s: string) => {
    if (s.startsWith(q)) stdout.write(s);
    else stdout.write("*");
  };
  const answer = await rl.question(q);
  out._writeToOutput = original;
  stdout.write("\n");
  return answer;
}

/** Entrée non interactive (redirection) : lit les 5 lignes attendues d'un coup. */
async function readPipedLines(): Promise<string[]> {
  const chunks: Buffer[] = [];
  for await (const c of stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8").split(/\r?\n/);
}

async function main() {
  let orgName: string, email: string, displayName: string, password: string, confirm: string;
  if (!stdin.isTTY) {
    [orgName = "", email = "", displayName = "", password = "", confirm = ""] = (await readPipedLines()).map((l, i) =>
      i < 3 ? l.trim() : l,
    );
  } else {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    orgName = (await rl.question("Nom de l'organisation (ex. groupe) : ")).trim();
    email = (await rl.question("E-mail de l'administrateur : ")).trim();
    displayName = (await rl.question("Nom affiché : ")).trim();
    password = await askHidden(rl, "Mot de passe (12 caractères min.) : ");
    confirm = await askHidden(rl, "Confirmer le mot de passe : ");
    rl.close();
  }
  if (!orgName || !email || !displayName) throw new Error("Tous les champs sont obligatoires.");
  if (password !== confirm) throw new Error("Les mots de passe ne correspondent pas.");
  const policy = validatePasswordPolicy(password);
  if (policy) throw new Error(policy);
  const result = await createFirstOwner({ orgName, email, displayName, password }, db, { allowExisting: true });
  if (!result.ok) throw new Error(result.message);
  console.log(
    `Organisation « ${orgName} » créée. Connectez-vous avec ${email}, puis créez sociétés et établissements dans Administration.`,
  );
}
main()
  .then(() => pool.end())
  .catch(async (e) => {
    console.error(e instanceof Error ? e.message : e);
    await pool.end();
    process.exit(1);
  });
