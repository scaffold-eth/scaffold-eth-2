import { spawnSync } from "child_process";
import {
  DEV_KEYSTORES_DIR,
  KEYSTORES_DIR,
  cleanFoundryEnv,
  devPasswordEnv,
  parseKeystoreArgs,
  requireInteractiveTty,
} from "./keystoreHelpers.js";

const { keyName, dev } = parseKeystoreArgs("yarn account:reveal-pk [--dev] [--name <NAME>]");
if (!dev) requireInteractiveTty(`Revealing production keystore "${keyName}"`, ["CAST_UNSAFE_PASSWORD"]);

console.log("👀 This will reveal your private key on the console.\n");
const result = spawnSync(
  "cast",
  ["wallet", "decrypt-keystore", "--keystore-dir", dev ? DEV_KEYSTORES_DIR : KEYSTORES_DIR, "--", keyName],
  { stdio: "inherit", env: dev ? devPasswordEnv("CAST_UNSAFE_PASSWORD") : cleanFoundryEnv() },
);
if (result.status !== 0) {
  console.error(`\n❌ Failed to decrypt keystore "${keyName}". Wrong password, or no terminal to type it in?`);
  process.exit(1);
}
