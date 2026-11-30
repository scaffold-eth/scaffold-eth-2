// Builds the static export and uploads `out/` to BuidlGuidl IPFS (`yarn ipfs`).
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";

const UPLOAD_URL = "https://upload.bgipfs.com";
const GATEWAY_URL = "https://community.bgipfs.com/ipfs";

// Windows needs a shell to find yarn, and Node 24+ deprecates an args array with a shell (DEP0190)
const yarnCommand = args =>
  process.platform === "win32" ? [`yarn ${args.join(" ")}`, [], true] : ["yarn", args, false];

const fail = (message, error) => {
  console.error(`❌ ${message}${error ? `: ${error.message}` : ""}`);
  process.exit(1);
};

const runYarn = (args, failMessage, env = {}) => {
  const [command, commandArgs, shell] = yarnCommand(args);
  const { status, error } = spawnSync(command, commandArgs, {
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell,
  });
  if (status !== 0) fail(failMessage, error);
};

// Next's default type check (`experimental.useTypeScriptCli`) includes .next/dev/types, so a route deleted
// since the last `next dev` fails the build with TS2307.
try {
  rmSync(".next/dev/types", { recursive: true, force: true });
} catch (error) {
  console.warn(`⚠️  Could not delete .next/dev/types: ${error.message}`);
}

runYarn(["build"], "Build failed", { NEXT_PUBLIC_IPFS_BUILD: "true" });

// Checked in the build output because the URL can come from the shell, an env file or Vercel
if (existsSync("out/index.html") && /content="https?:\/\/localhost[:/"]/.test(readFileSync("out/index.html", "utf8"))) {
  console.warn(
    "⚠️  Open Graph and Twitter metadata point at localhost. Set NEXT_PUBLIC_PRODUCTION_URL in .env.local to the site's final URL.",
  );
}

runYarn(["bgipfs", "upload", "config", "init", "-u", UPLOAD_URL], "Upload config failed");

// The output is echoed while it's read for the CID, so bgipfs's keystore password prompt stays visible.
// stderr goes through a pipe too, to keep it in order with stdout.
const [command, commandArgs, shell] = yarnCommand(["bgipfs", "upload", "out"]);
const upload = spawn(command, commandArgs, { stdio: ["inherit", "pipe", "pipe"], shell });
let output = "";
upload.stdout.on("data", chunk => {
  process.stdout.write(chunk);
  output += chunk;
});
upload.stderr.on("data", chunk => process.stderr.write(chunk));
upload.on("error", error => fail("Upload failed", error));
upload.on("close", code => {
  // FORCE_COLOR adds ANSI codes
  const cid = output.replace(/\x1b\[[0-9;]*m/g, "").match(/CID: (\S+)/)?.[1];
  if (code !== 0 || !cid) fail("Upload failed");
  console.log(`🚀 Upload complete! Your site is now available at: ${GATEWAY_URL}/${cid}`);
});
