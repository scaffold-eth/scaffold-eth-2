// How e2e (https://e2e.com) runs the journeys: one Chromium against the generated app's dev server.
// `yarn verify:e2e` (verify.ts) generates the app, starts its chain and deploys first, then runs
// this config and tells it through the environment which app that is.

import { htmlReporter } from "@e2e-dev/html-reporter";
import { web } from "@e2e-dev/web";
import type { E2EConfig } from "e2e";
import { NEXT_ENV } from "./lib/app.ts";
import { DESKTOP } from "./lib/layout.ts";

const { SE2_APP_DIR: appDir, SE2_FLAVOR: flavor, SE2_PORT: port = "3000" } = process.env;
if (appDir === undefined || flavor === undefined) {
  throw new Error("Run the journeys with `yarn verify:e2e`. See e2e/README.md.");
}
// Everything e2e writes about a run. Each flavor has its own, so one flavor's run leaves the other's alone.
const output = `.e2e/${flavor}`;

export default {
  tests: "journeys.e2e.ts",
  // The journeys share one chain and build on each other, so they run in order on one worker. A
  // failed check is not retried: the retry would start from the chain the first attempt left behind.
  workers: 1,
  retries: 0,
  // Generous, because the dev server compiles each route on its first visit and CI runners are
  // slow. Only a failing assertion ever waits this long.
  assertionTimeout: 20_000,
  output,
  // Next to e2e's report.json: every test with its steps, errors and screenshots as one page, report.html.
  reporters: ["list", htmlReporter()],
  targets: [
    {
      engine: web({ viewport: DESKTOP, colorScheme: "light" }),
      app: {
        url: `http://localhost:${port}`,
        // Headless Chromium refuses the clipboard unless it is granted. The wallet journey copies an address.
        permissions: { "clipboard-read": "grant", "clipboard-write": "grant" },
        // e2e starts the dev server, waits until it answers, and stops it when the run ends or is interrupted.
        command: {
          executable: "yarn",
          args: ["start"],
          cwd: appDir,
          // The app is configured through NEXT_PUBLIC_* variables. The production build that
          // `yarn verify:e2e` runs next to the journeys sees the same ones, and neither reports to Next.js.
          inheritEnv: ["NEXT_PUBLIC_*"],
          env: { PORT: port, ...NEXT_ENV },
          startupTimeout: 180_000,
          log: `${output}/logs/start.log`,
        },
      },
    },
  ],
} satisfies E2EConfig;
