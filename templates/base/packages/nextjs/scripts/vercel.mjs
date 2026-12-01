// `yarn vercel` is the Vercel CLI, run at the monorepo root: `yarn vercel --prod`, `yarn vercel env pull`, `yarn vercel logs`.
// A deploy first makes sure the Vercel project builds packages/nextjs (its Root Directory), so Vercel installs with
// the root yarn.lock, resolutions and .yarnrc.yml.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isatty } from "node:tty";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const vercelCli = createRequire(import.meta.url).resolve("vercel/dist/vc.js");
const args = process.argv.slice(2);
const yes = args.includes("--yes") || args.includes("-y");

// Runs the CLI at the repo root and exits on failure. With stdout "pipe" it returns the CLI's stdout.
// Without a terminal the CLI gets no stdin, because it can wait forever on a pipe that stays open.
const vercel = (cliArgs, stdout = "inherit") => {
  const result = spawnSync(process.execPath, [vercelCli, ...cliArgs], {
    cwd: repoRoot,
    stdio: [isatty(0) ? "inherit" : "ignore", stdout, "inherit"],
    encoding: "utf8",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
};

// Like the CLI itself: no command, or flags only, means deploy. Any other command goes straight to the CLI.
const isDeploy = !args[0] || args[0] === "deploy" || args[0].startsWith("-");
if (!isDeploy || ["--help", "-h", "--version", "-v"].some(flag => args.includes(flag))) {
  vercel(args);
  process.exit(0);
}
const deployArgs = args[0] === "deploy" ? args.slice(1) : args;

// The user's flags that pick the account, team and project, in `--flag value` or `--flag=value` form
const pickFlags = flags =>
  args.flatMap((arg, i) => {
    if (flags.includes(arg)) return args.slice(i, i + 2);
    return flags.some(flag => arg.startsWith(`${flag}=`)) ? [arg] : [];
  });
const account = pickFlags(["--token", "-t", "--scope", "-S", "--team", "-T"]);
const projectFlag = pickFlags(["--project"]);
// `project inspect`, `project update` and `ls` take the project as an argument, not as a flag
const project = projectFlag.slice(-1).map(arg => arg.replace(/^--project=/, ""));

if (!existsSync(path.join(repoRoot, ".vercel", "project.json"))) {
  // `vercel link` rejects deploy-only flags like --prod, so it only gets the ones it understands
  vercel(["link", ...(yes ? ["--yes"] : []), ...account, ...projectFlag]);
}

// Without both settings the build succeeds but every URL returns 404
const settings = ["--root-directory", "packages/nextjs", "--framework", "nextjs"];
const readJson = cliArgs => JSON.parse(vercel([...cliArgs, ...project, "--json", ...account], "pipe"));
const { name, rootDirectory, framework } = readJson(["project", "inspect"]);
if (rootDirectory !== "packages/nextjs" || framework !== "nextjs") {
  // A project that already has deployments may have been picked by mistake, so changing it needs --yes
  if (!yes && readJson(["ls", "--limit", "1"]).deployments.length > 0) {
    console.error(
      `Nothing was deployed. The Vercel project "${name}" already has deployments and builds from another folder.\n` +
        "Run `yarn vercel --yes` to make it build packages/nextjs, or delete the `.vercel` folder to pick another project.",
    );
    process.exit(1);
  }
  vercel(["project", "update", ...project, ...settings, "--yes", ...account]);
}

vercel(["deploy", "--build-env", "VERCEL_TELEMETRY_DISABLED=1", ...deployArgs]);
