import { spawn } from "child_process";
import { existsSync, mkdirSync } from "fs";
import { homedir } from "os";
import { join } from "path";
import readline from "readline";
import { fileURLToPath } from "url";

const KEYSTORES_DIR = join(homedir(), ".foundry", "keystores");
const LOCALHOST_KEYSTORE = "scaffold-eth-default";

/**
 * Creates a new password-protected keystore via `cast wallet new <dir> <name>` so cast handles
 * key generation, password prompting, and writing directly without passing the key through argv.
 */
export async function createPasswordKeystore(rawName) {
  const name = rawName.trim();
  if (!name) {
    console.error("\n❌ The keystore name can't be empty");
    process.exit(1);
  }
  if (name.toLowerCase() === LOCALHOST_KEYSTORE) {
    console.error(`\n❌ '${name}' is reserved for localhost deployments. Pick another name.`);
    process.exit(1);
  }
  // Reject paths and leading "-" so cast never treats the name as a CLI flag
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(name)) {
    console.error(`\n❌ '${name}' is not a valid keystore name: use letters, numbers, - or _ (not starting with -)`);
    process.exit(1);
  }
  if (existsSync(join(KEYSTORES_DIR, name))) {
    console.error(`\n❌ Keystore '${name}' already exists in ~/.foundry/keystores. Pick another name.`);
    process.exit(1);
  }

  mkdirSync(KEYSTORES_DIR, { recursive: true });
  console.log("\n🔑 Generating new wallet (choose a password for the keystore)...");
  const code = await new Promise(resolve => {
    const child = spawn("cast", ["wallet", "new", KEYSTORES_DIR, name], { stdio: "inherit" });
    child.on("error", error => {
      console.error(`\n❌ Couldn't run cast: ${error.message}`);
      resolve(1);
    });
    child.on("close", resolve);
  });
  if (code !== 0) {
    console.error(code == null ? "\n❌ Cancelled." : `\n❌ Error creating keystore '${name}'`);
    process.exit(1);
  }
  return name;
}

async function createKeystore() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const keystoreName = await new Promise(resolve => rl.question("\nEnter name for new keystore: ", resolve));
  // Close readline before cast reads the password from the terminal
  rl.close();

  const name = await createPasswordKeystore(keystoreName);
  console.log("\n💰 Fund the address and re-run the deploy command to use this keystore.");
  console.log(`\nTIP: Use \`yarn account\` and select \`${name}\` keystore to check if the address is funded.`);
}

// Run the function if this script is called directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createKeystore()
    .then(() => {
      process.exit(0);
    })
    .catch(error => {
      console.error(error);
      process.exit(1);
    });
}

export { createKeystore };
