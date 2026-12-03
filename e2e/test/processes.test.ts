// Real processes: each test starts a shell that starts a child of its own, the way `yarn chain`
// starts a node, and checks that nothing of it is left afterwards.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  cancelAllProcesses,
  claimedPorts,
  claimPort,
  runCommand,
  startService,
  stopAllProcesses,
} from "../lib/processes.ts";
import { tempDir } from "./fixtures.ts";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (condition: () => boolean, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await sleep(25);
  return condition();
};

/** A shell script that starts `grandchild` in the background and writes both process ids to `pids`. */
const family = (dir: string, grandchild: string, then: string) => {
  const pids = path.join(dir, "pids");
  const script = `${grandchild} & echo "$$ $!" > "${pids}"; ${then}`;
  const read = async () => {
    assert.ok(await until(() => existsSync(pids) && readFileSync(pids, "utf8").trim().split(" ").length === 2));
    const [child, grandchildPid] = readFileSync(pids, "utf8").trim().split(" ").map(Number);
    return { child, grandchild: grandchildPid };
  };
  return { script, read };
};

test("stopping everything ends a running command together with the child it started", async () => {
  const dir = tempDir();
  const { script, read } = family(dir, "sleep 300", "wait");
  const command = runCommand("sh", ["-c", script], { cwd: dir, logFile: path.join(dir, "log"), timeoutMs: 60_000 });
  const outcome = command.then(
    () => "finished",
    (error: Error) => error.message,
  );
  const pids = await read();
  assert.ok(isAlive(pids.child) && isAlive(pids.grandchild), "both are running before the stop");

  await stopAllProcesses();
  assert.match(await outcome, /exited with null/);
  assert.ok(await until(() => !isAlive(pids.child) && !isAlive(pids.grandchild)), "neither process is left");
});

test("a child that outlives the process that started it, and ignores SIGTERM, is still stopped", async () => {
  const dir = tempDir();
  // The shell exits at once. Its child keeps running in the same group and does not react to SIGTERM.
  const { script, read } = family(dir, `sh -c 'trap "" TERM; sleep 300'`, "exit 0");
  const service = startService("orphan maker", "sh", ["-c", script], { cwd: dir, logFile: path.join(dir, "log") });
  const pids = await read();
  assert.equal(await service.exited, 0);
  assert.ok(isAlive(pids.grandchild), "the grandchild outlived the service's own process");

  await stopAllProcesses(200);
  assert.ok(await until(() => !isAlive(pids.grandchild)), "the grandchild was killed");
});

test("a free port is claimed for the run, a port another process listens on is refused and not claimed", async () => {
  const server = net.createServer().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const { port: taken } = server.address() as net.AddressInfo;
  try {
    await assert.rejects(claimPort(taken, "Pass another --port."), new RegExp(`Port ${taken} is already in use. Pass`));
    assert.ok(!claimedPorts().includes(taken), "a port that belongs to someone else is not this run's to release");
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  // The server is gone, so the port is free now. Nothing has to listen on a claimed port for it to count.
  await claimPort(taken, "");
  assert.ok(claimedPorts().includes(taken));
});

test("cancelling the run kills child and grandchild, and nothing can be started afterwards", async () => {
  const dir = tempDir();
  const options = { cwd: dir, logFile: path.join(dir, "log"), timeoutMs: 60_000 };
  const { script, read } = family(dir, "sleep 300", "wait");
  const outcome = runCommand("sh", ["-c", script], options).then(
    () => "finished",
    (error: Error) => error.message,
  );
  const pids = await read();

  await cancelAllProcesses();
  assert.match(await outcome, /stopped because the run was cancelled/);
  assert.ok(await until(() => !isAlive(pids.child) && !isAlive(pids.grandchild)), "neither process is left");
  await assert.rejects(runCommand("sh", ["-c", "true"], options), /The run was cancelled/);
  assert.throws(() => startService("late", "sh", ["-c", "true"], options), /The run was cancelled/);
});
