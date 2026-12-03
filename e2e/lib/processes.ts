// Child processes for the app under test. Every child leads its own process group, so stopping
// it also stops whatever it started (yarn -> workspace script -> hardhat node, make -> anvil).
//
// Every group is tracked from the moment it is spawned until nothing is left in it, whether it is
// a long-running service or a command that runs to completion. `stopAllProcesses` and
// `cancelAllProcesses` therefore reach a scaffold or a build that is still running, and children
// that outlived the process that started them.

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export type Service = {
  name: string;
  logFile: string;
  child: ChildProcess;
  /** Resolves with the exit code once the process has ended. */
  exited: Promise<number | null>;
};

type SpawnOptions = { cwd: string; logFile: string; env?: NodeJS.ProcessEnv };

type Group = { child: ChildProcess; exited: Promise<number | null> };

const groups = new Set<Group>();
const ports = new Set<number>();
let cancelled = false;

/**
 * Claims `port` for something this run is about to start there. Throws, with `hint` on what to do,
 * when another process already listens on it.
 */
export const claimPort = async (port: number, hint: string) => {
  if (await isPortOpen(port)) throw new Error(`Port ${port} is already in use. ${hint}`);
  ports.add(port);
};

/** The ports this run claimed, whether or not anything came up there. They have to be free again when the run ends. */
export const claimedPorts = (): number[] => [...ports];

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals | 0): boolean => {
  if (child.pid === undefined) return false;
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch {
    // The group is already gone.
    return false;
  }
};

/** Whether any process of the group is still alive: the leader, or something it started. */
const isGroupAlive = (child: ChildProcess) => signalGroup(child, 0);

/** Forgets groups that have ended since they were last looked at, so a stale group id is never signalled. */
const forgetEndedGroups = () => {
  for (const group of groups) {
    const leaderEnded = group.child.exitCode !== null || group.child.signalCode !== null;
    if (leaderEnded && !isGroupAlive(group.child)) groups.delete(group);
  }
};

const spawnInGroup = (command: string, args: string[], { cwd, logFile, env }: SpawnOptions): Group => {
  if (cancelled) throw new Error(`The run was cancelled, so \`${[command, ...args].join(" ")}\` was not started`);
  forgetEndedGroups();
  const log = openSync(logFile, "a");
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", log, log],
    detached: true,
  });
  closeSync(log);
  const exited = new Promise<number | null>(resolve => {
    child.once("error", () => resolve(null));
    child.once("exit", code => resolve(code));
  });
  const group: Group = { child, exited };
  groups.add(group);
  // The leader can exit before its children do. The group stays tracked for as long as any of them
  // lives, and is forgotten right away otherwise, before the system can give its id to someone else.
  void exited.then(() => {
    if (!isGroupAlive(child)) groups.delete(group);
  });
  return group;
};

/** Last lines of a log file, for error messages. */
export const tail = (logFile: string, lines = 15): string => {
  try {
    return readFileSync(logFile, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
};

/** Starts a long-running process. Stop it with `stopAllProcesses`. */
export const startService = (name: string, command: string, args: string[], options: SpawnOptions): Service => ({
  name,
  logFile: options.logFile,
  ...spawnInGroup(command, args, options),
});

const untilGone = async (group: Group, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (isGroupAlive(group.child)) {
    if (Date.now() >= deadline) return false;
    await sleep(50);
  }
  return true;
};

const stopGroup = async (group: Group, graceMs: number) => {
  signalGroup(group.child, "SIGTERM");
  if (!(await untilGone(group, graceMs))) {
    signalGroup(group.child, "SIGKILL");
    await untilGone(group, 2000);
  }
  await group.exited;
  groups.delete(group);
};

/** Stops everything this run started and is still alive: services, commands, and their children. */
export const stopAllProcesses = async (graceMs = 5000) => {
  forgetEndedGroups();
  await Promise.all([...groups].map(group => stopGroup(group, graceMs)));
};

/** Stops everything like `stopAllProcesses`, and refuses to start anything from now on. For Ctrl+C. */
export const cancelAllProcesses = (graceMs = 5000) => {
  cancelled = true;
  return stopAllProcesses(graceMs);
};

/** Last resort for an abrupt exit, where nothing can be awaited. */
export const killAllProcessesNow = () => {
  for (const group of groups) signalGroup(group.child, "SIGKILL");
};

/** Runs a command to completion. Rejects, with the end of its log, when it fails or takes too long. */
export const runCommand = async (
  command: string,
  args: string[],
  options: SpawnOptions & { timeoutMs: number },
): Promise<void> => {
  const { child, exited } = spawnInGroup(command, args, options);
  const label = [command, ...args].join(" ");
  const timedOut = Symbol("timed out");
  const timer = AbortSignal.timeout(options.timeoutMs);
  const outcome = await Promise.race([
    exited,
    new Promise<typeof timedOut>(resolve => timer.addEventListener("abort", () => resolve(timedOut))),
  ]);
  if (outcome === timedOut) {
    signalGroup(child, "SIGKILL");
    throw new Error(`\`${label}\` did not finish within ${options.timeoutMs / 1000}s\n${tail(options.logFile)}`);
  }
  if (cancelled) throw new Error(`\`${label}\` was stopped because the run was cancelled`);
  if (outcome !== 0) throw new Error(`\`${label}\` exited with ${outcome}\n${tail(options.logFile)}`);
};

export const isPortOpen = (port: number, host = "127.0.0.1"): Promise<boolean> =>
  new Promise(resolve => {
    const socket = net.connect({ port, host });
    socket.setTimeout(1000);
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });

/** Polls `ready` until it holds. Fails early when the service that should make it hold has exited. */
export const waitUntilReady = async (
  what: string,
  ready: () => Promise<boolean>,
  { timeoutMs, service }: { timeoutMs: number; service?: Service },
) => {
  const deadline = Date.now() + timeoutMs;
  let exitCode: number | null | undefined;
  void service?.exited.then(code => (exitCode = code));
  while (Date.now() < deadline) {
    if (await ready().catch(() => false)) return;
    if (exitCode !== undefined && service) {
      throw new Error(`${service.name} exited with ${exitCode} before ${what}\n${tail(service.logFile)}`);
    }
    await sleep(250);
  }
  throw new Error(`${what} did not happen within ${timeoutMs / 1000}s\n${service ? tail(service.logFile) : ""}`);
};
