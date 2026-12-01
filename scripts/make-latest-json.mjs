/**
 * Compone el `latest.json` que consulta el autoactualizador a partir de los
 * artefactos que deja `tauri build` cuando `createUpdaterArtifacts` está activo.
 *
 *   node scripts/make-latest-json.mjs <tag> [notas]
 *
 * Ejemplo:
 *   node scripts/make-latest-json.mjs v0.1.1 "Arreglos de reproducción"
 *
 * Escribe `latest.json` en la raíz del bundle. Súbelo a la release junto al
 * `.nsis.zip` y su `.sig`. En CI esto lo hace tauri-action con
 * `includeUpdaterJson`.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repo = "Jeliopt/cinevia";
const bundle = "src-tauri/target/release/bundle/nsis";

const tag = process.argv[2];
const notes = process.argv[3] ?? "";
if (!tag) {
  console.error("falta el tag: node scripts/make-latest-json.mjs v0.1.1");
  process.exit(1);
}

const files = readdirSync(bundle).filter((name) => statSync(join(bundle, name)).isFile());

// Tauri v2 firma el propio instalador NSIS: `...-setup.exe` + `...-setup.exe.sig`.
// Si algún día genera el `.nsis.zip`, también se acepta. Se ordena por fecha
// porque en la carpeta conviven instaladores de versiones anteriores.
const candidates = files
  .filter((name) => name.endsWith(".nsis.zip") || name.endsWith("-setup.exe"))
  .sort((a, b) => statSync(join(bundle, b)).mtimeMs - statSync(join(bundle, a)).mtimeMs);

const artifact = candidates.find((name) => files.includes(`${name}.sig`));
const sig = artifact ? `${artifact}.sig` : undefined;

if (!artifact || !sig) {
  console.error(
    `no encuentro el instalador firmado en ${bundle}.\n` +
      "Compila con TAURI_SIGNING_PRIVATE_KEY definida y createUpdaterArtifacts activo.",
  );
  process.exit(1);
}

// La versión sale del propio nombre del artefacto: Cinevia_0.1.1_x64-setup.exe
const version = /_(\d+\.\d+\.\d+)_/.exec(artifact)?.[1];
if (!version) {
  console.error(`no puedo leer la versión de ${artifact}`);
  process.exit(1);
}

const manifest = {
  version,
  notes,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": {
      signature: readFileSync(join(bundle, sig), "utf8").trim(),
      url: `https://github.com/${repo}/releases/download/${tag}/${artifact}`,
    },
  },
};

const out = join(bundle, "latest.json");
writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
console.log(`escrito ${out}`);
console.log(JSON.stringify(manifest, null, 2));
