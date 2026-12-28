// Modèle U²-Netp pour le détourage des photos de produits (v0.239) : 4,6 Mo, licence Apache-2.0
// (github.com/xuebinqin/U-2-Net), au format ONNX publié par rembg (MIT). Empreinte SHA-256 vérifiée ; jamais commité.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx";
const SHA = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8";
const dir = process.argv[2] ?? "models";
const file = path.join(dir, "u2netp.onnx");
const sha = (b) => createHash("sha256").update(b).digest("hex");
if (existsSync(file) && sha(readFileSync(file)) === SHA) process.exit(0);
mkdirSync(dir, { recursive: true });
// Le serveur refuse parfois (403) quand beaucoup de contrôles tournent ensemble : on insiste un peu plus d'une minute.
let last;
for (let i = 0; i < 6; i++) {
  try {
    const r = await fetch(URL, { redirect: "follow" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    if (sha(b) !== SHA) throw new Error("empreinte SHA-256 inattendue");
    writeFileSync(`${file}.tmp`, b);
    renameSync(`${file}.tmp`, file);
    console.log(`Modèle de détourage : ${file} (${b.length} octets)`);
    process.exit(0);
  } catch (e) {
    last = e;
    await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
  }
}
console.error("Téléchargement du modèle de détourage impossible :", last);
process.exit(1);
