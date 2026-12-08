import { type ChildProcess, execFile, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

export type Service = {
  name: string;
  logFile: string;
  child: ChildProcess;
  exited: Promise<number | null>;
};

type SpawnOptions = { cwd: string; logFile: string; env?: NodeJS.ProcessEnv };

type Group = { child: ChildProcess; exited: Promise<number | null> };

const groups = new Set<Group>();
const ports = new Set<number>();
let cancelled = false;

export const attemptedPorts = (): number[] => [...ports];

const signalGroup = (child: ChildProcess, signal: NodeJS.Signals | 0): boolean => {
  if (child.pid === undefined) return false;
  try {
    process.kill(-child.pid, signal);
    return true;
  } catch (error) {
    // macOS answers EPERM for a group that holds only zombies.
    const { code } = error as NodeJS.ErrnoException;
    if (code === "ESRCH" || code === "EPERM") return false;
    throw error;
  }
};

const isGroupAlive = (child: ChildProcess) => signalGroup(child, 0);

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
  // The OS hands a process-group id to someone else once the group is empty.
  void exited.then(() => {
    if (!isGroupAlive(child)) groups.delete(group);
  });
  return group;
};

export const tail = (logFile: string, lines = 15): string => {
  try {
    return readFileSync(logFile, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "";
  }
};

export const startService = (
  name: string,
  command: string,
  args: string[],
  { port, ...options }: SpawnOptions & { port?: number },
): Service => {
  const group = spawnInGroup(command, args, options);
  if (port !== undefined) ports.add(port);
  return { name, logFile: options.logFile, ...group };
};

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

export const stopAllProcesses = async (graceMs = 5000) => {
  forgetEndedGroups();
  await Promise.all([...groups].map(group => stopGroup(group, graceMs)));
};

export const cancelAllProcesses = (graceMs = 5000) => {
  cancelled = true;
  return stopAllProcesses(graceMs);
};

export const killAllProcessesNow = () => {
  for (const group of groups) signalGroup(group.child, "SIGKILL");
};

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

export type ExecOutput = { error: Error | null; stdout: string; stderr: string };

export const exec = (
  command: string,
  args: string[],
  { env, cwd, stdin, timeoutMs }: { env?: NodeJS.ProcessEnv; cwd?: string; stdin?: string; timeoutMs?: number } = {},
): Promise<ExecOutput> =>
  new Promise((resolve, reject) => {
    const options = { env, cwd, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 };
    const child = execFile(command, args, options, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    child.stdin?.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EPIPE") reject(error);
    });
    child.stdin?.end(stdin);
  });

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
