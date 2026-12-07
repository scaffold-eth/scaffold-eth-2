import { spawnSync } from "child_process";
import {
  DEV_KEYSTORES_DIR,
  KEYSTORES_DIR,
  cleanFoundryEnv,
  devPasswordEnv,
  parseKeystoreArgs,
  printDeployHint,
  requireInteractiveTty,
} from "./keystoreHelpers.js";

const { keyName, dev } = parseKeystoreArgs("yarn generate [--dev] [--name <NAME>] [--force]", { write: true });
if (!dev) requireInteractiveTty("Generating a production keystore", ["CAST_PASSWORD"]);

console.log("👛 Generating new wallet\n");
// `cast wallet new <DIR> <NAME>` writes the keystore itself, so the private key never leaves cast.
// Prod asks for a password in the terminal; dev reads it from the dev password file via env.
const result = spawnSync("cast", ["wallet", "new", dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR, keyName], {
  stdio: "inherit",
  env: dev ? devPasswordEnv("CAST_PASSWORD", { write: true }) : cleanFoundryEnv(),
});
if (result.status !== 0) {
  console.error(
    `\n❌ Failed to generate keystore "${keyName}".${dev ? "" : " Prod keystores need a password typed in a terminal (or use --dev)."}`,
  );
  process.exit(1);
}

console.log(`🔐 Saved as "${keyName}" in ${dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR}`);
printDeployHint(keyName);
