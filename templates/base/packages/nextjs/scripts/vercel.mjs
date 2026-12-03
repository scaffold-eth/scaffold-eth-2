// `yarn vercel` is the Vercel CLI, run at the monorepo root: `yarn vercel --prod`, `yarn vercel env ls`, `yarn vercel logs`.
// Paths are relative to the root too: `yarn vercel env pull packages/nextjs/.env.local`.
// A deploy first makes sure the Vercel project builds packages/nextjs (its Root Directory), so Vercel installs with
// the root yarn.lock, resolutions and .yarnrc.yml.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isatty } from "node:tty";

const repoRoot = path.resolve(import.meta.dirname, "../../..");
const vercelCli = createRequire(import.meta.url).resolve("vercel/dist/vc.js");
const args = process.argv.slice(2);
const yes = args.includes("--yes") || args.includes("-y");

// Runs the CLI at the repo root and exits on failure. With stdout "pipe" it returns the CLI's stdout.
// Without a terminal, deploys get no stdin because the CLI can wait forever on a pipe that stays open.
const vercel = (cliArgs, stdout = "inherit", stdin = isatty(0) ? "inherit" : "ignore") => {
  const result = spawnSync(process.execPath, [vercelCli, ...cliArgs], {
    cwd: repoRoot,
    stdio: [stdin, stdout, "inherit"],
    encoding: "utf8",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
};

// Like the CLI itself: no command, or flags only, means deploy. Any other command goes straight to the CLI.
const isDeploy = !args[0] || args[0] === "deploy" || args[0].startsWith("-");
// Help and dry runs change nothing, so they skip the link and the settings check.
if (!isDeploy || ["--help", "-h", "--version", "-v", "--dry"].some(flag => args.includes(flag))) {
  // Other commands can read stdin: `echo value | yarn vercel env add NAME production`
  vercel(args, "inherit", isDeploy ? undefined : "inherit");
  process.exit(0);
}
const deployArgs = args[0] === "deploy" ? args.slice(1) : args;

// On Windows the CLI matches .vercelignore with backslash paths, and its `ignore` package (4.0.6) only turns those into
// forward slashes when the path is all ASCII. A path like public\dévcon.png then matches `/*` and is left out of the upload.
if (process.platform === "win32") {
  const skip = new Set(["node_modules", ".next", ".vercel", "out"]);
  const nonAscii = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (/[^\x00-\x7f]/.test(entry.name)) nonAscii.push(path.relative(repoRoot, full));
      else if (entry.isDirectory()) walk(full);
    }
  };
  walk(path.join(repoRoot, "packages", "nextjs"));
  if (nonAscii.length > 0) {
    console.error(
      "Nothing was deployed. On Windows the Vercel CLI leaves out files and folders with non-ASCII names, " +
        "so these would be missing from the deployment:\n" +
        nonAscii.map(file => `  ${file}`).join("\n") +
        "\nRename them to ASCII names, or deploy from macOS, Linux or WSL.",
    );
    process.exit(1);
  }
}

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

const projectJson = path.join(repoRoot, ".vercel", "project.json");
const firstLink = !existsSync(projectJson);
if (firstLink) {
  // `vercel link` rejects deploy-only flags like --prod, so it only gets the ones it understands
  vercel(["link", ...(yes ? ["--yes"] : []), ...account, ...projectFlag]);
}

// Without both settings the build succeeds but every URL returns 404
const settings = ["--root-directory", "packages/nextjs", "--framework", "nextjs"];
const readJson = cliArgs => JSON.parse(vercel([...cliArgs, ...project, "--json", ...account], "pipe"));
const { name, rootDirectory, framework } = readJson(["project", "inspect"]);
const wrongSettings = rootDirectory !== "packages/nextjs" || framework !== "nextjs";
// A project that already has deployments may be the wrong one: `vercel link --yes` takes the project named like this
// folder without asking. So deploying to a project picked that way, or changing a project's build settings, needs
// --yes and the project named with --project or VERCEL_PROJECT_ID.
const named = yes && (project.length > 0 || process.env.VERCEL_PROJECT_ID);
if ((wrongSettings || (firstLink && yes)) && !named && readJson(["ls", "--limit", "1"]).deployments.length > 0) {
  // Without the link this run made, a rerun stops here again
  if (firstLink) rmSync(projectJson);
  console.error(
    `Nothing was deployed. The Vercel project "${name}" already has deployments and ` +
      `${wrongSettings ? "builds from another folder" : "was picked by this folder's name"}.\n` +
      `Right project? Run \`yarn vercel --yes --project ${name}\`${wrongSettings ? " to overwrite its build settings" : ""}.\n` +
      "Wrong project? Run `yarn vercel --yes --project <new-name>` to create one.",
  );
  process.exit(1);
}
if (wrongSettings) vercel(["project", "update", ...project, ...settings, "--yes", ...account]);

vercel(["deploy", "--build-env", "VERCEL_TELEMETRY_DISABLED=1", ...deployArgs]);
