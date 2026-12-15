import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import {
  attemptedPorts,
  cancelAllProcesses,
  exec,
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
  const { script, read } = family(dir, `sh -c 'trap "" TERM; sleep 300'`, "exit 0");
  const service = startService("orphan maker", "sh", ["-c", script], {
    cwd: dir,
    logFile: path.join(dir, "log"),
    port: 48_911,
  });
  const pids = await read();
  assert.equal(await service.exited, 0);
  assert.ok(isAlive(pids.grandchild), "the grandchild outlived the service's own process");
  assert.ok(attemptedPorts().includes(48_911), "the port is recorded although nothing ever listened on it");

  await stopAllProcesses(200);
  assert.ok(await until(() => !isAlive(pids.grandchild)), "the grandchild was killed");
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

test("a command that outruns its timeout is killed and returns an error", async () => {
  const startedAt = Date.now();
  const slow = await exec("sleep", ["300"], { timeoutMs: 200 });
  assert.ok(slow.error, "the timeout is reported as an error");
  assert.ok(Date.now() - startedAt < 5000, "it did not wait for the command to finish");

  const quick = await exec("sh", ["-c", "echo done"], { timeoutMs: 5000 });
  assert.deepEqual([quick.error, quick.stdout], [null, "done\n"]);
});
