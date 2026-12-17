// Lecture des codes-barres sur iPhone et iPad (lot 2 Achats, A-18) : le moteur ZXing (WebAssembly, licence MIT) est servi
// par ALTAIR lui-même (public/vendor), jamais par un CDN. Copié depuis node_modules avant chaque build.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const bd = dirname(dirname(dirname(require.resolve("barcode-detector/ponyfill"))));
const zx = join(
  dirname(dirname(dirname(createRequire(join(bd, "package.json")).resolve("zxing-wasm/reader")))),
  "reader",
);
const wasm = readdirSync(zx).find((f) => f.endsWith(".wasm"));
if (!wasm) throw new Error(`zxing_reader.wasm introuvable dans ${zx}`);
mkdirSync("public/vendor", { recursive: true });
copyFileSync(join(zx, wasm), "public/vendor/zxing_reader.wasm");
console.log(`ZXing : ${wasm} copié dans public/vendor/`);
