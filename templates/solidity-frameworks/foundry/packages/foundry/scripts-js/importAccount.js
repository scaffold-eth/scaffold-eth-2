import { spawnSync } from "child_process";
import { mkdtempSync, renameSync, rmSync } from "fs";
import { join } from "path";
import {
  DEV_KEYSTORES_DIR,
  KEYSTORES_DIR,
  cleanFoundryEnv,
  devPasswordEnv,
  keystorePath,
  parseKeystoreArgs,
  printDeployHint,
  requireInteractiveTty,
} from "./keystoreHelpers.js";

const { keyName, dev, force } = parseKeystoreArgs("yarn account:import [--dev] [--name <NAME>] [--force]", {
  write: true,
});

// `cast wallet import --interactive` reads the private key from /dev/tty.
requireInteractiveTty("Importing a keystore with `yarn account:import`");

const targetDir = dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR;
// `cast wallet import` refuses to overwrite, so --force stages in a private temp dir on the
// same filesystem and atomically swaps the file into place only on success.
const stagingDir = force ? mkdtempSync(join(targetDir, ".se2-import-")) : targetDir;

console.log("👛 Importing wallet\n");
try {
  const result = spawnSync("cast", ["wallet", "import", "--keystore-dir", stagingDir, "--interactive", "--", keyName], {
    stdio: "inherit",
    env: dev ? devPasswordEnv("CAST_UNSAFE_PASSWORD", { write: true }) : cleanFoundryEnv(),
  });
  if (result.status !== 0) {
    console.error(`\n❌ Failed to import keystore "${keyName}". Paste the private key in a terminal.`);
    process.exit(1);
  }
  if (force) renameSync(join(stagingDir, keyName), keystorePath(keyName, dev));
} finally {
  if (force) rmSync(stagingDir, { recursive: true, force: true });
}

console.log(`🔐 Saved as "${keyName}" in ${targetDir}`);
printDeployHint(keyName);
