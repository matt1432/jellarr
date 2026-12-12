import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { withRunLock } from "../../src/lib/run-lock";

let dir: string;
let bundle: string;

function runCli(args: string[], env: NodeJS.ProcessEnv = {}): ChildProcess {
  return spawn(process.execPath, [bundle, ...args], {
    env: { PATH: process.env.PATH, TMPDIR: dir, ...env },
    stdio: "ignore",
  });
}

function exitsWithin(child: ChildProcess, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve: (exited: boolean) => void) => {
    if (child.exitCode !== null) {
      resolve(true);
      return;
    }
    const timer: NodeJS.Timeout = setTimeout(() => {
      resolve(false);
    }, ms);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

async function waitsWhileHeld(
  lockFile: string,
  start: () => ChildProcess,
): Promise<{ exitedWhileHeld: boolean; exitedAfterRelease: boolean }> {
  let child!: ChildProcess;
  const exitedWhileHeld: boolean = await withRunLock(lockFile, () => {
    child = start();
    return exitsWithin(child, 2000);
  });
  return {
    exitedWhileHeld,
    exitedAfterRelease: await exitsWithin(child, 5000),
  };
}

describe("cli run lock", () => {
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "jellarr-cli-lock-"));
    bundle = join(dir, "bundle.cjs");
    await build({
      bundle: true,
      entryPoints: ["./src/cli/index.ts"],
      format: "cjs",
      logLevel: "silent",
      outfile: bundle,
      platform: "node",
    });
  });

  afterAll(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("should make apply wait for the lock given by --lockFile", async () => {
    // Arrange
    const lockFile: string = join(dir, "flag.lock");

    // Act
    const result: { exitedWhileHeld: boolean; exitedAfterRelease: boolean } =
      await waitsWhileHeld(lockFile, () =>
        runCli([
          "apply",
          "--configFile",
          join(dir, "missing.yml"),
          "--lockFile",
          lockFile,
        ]),
      );

    // Assert
    expect(result).toEqual({
      exitedWhileHeld: false,
      exitedAfterRelease: true,
    });
  }, 15000);

  it("should make apply wait for the lock given by JELLARR_LOCK_FILE", async () => {
    // Arrange
    const lockFile: string = join(dir, "env.lock");

    // Act
    const result: { exitedWhileHeld: boolean; exitedAfterRelease: boolean } =
      await waitsWhileHeld(lockFile, () =>
        runCli(
          ["apply", "--configFile", join(dir, "missing.yml")],
          Object.fromEntries([["JELLARR_LOCK_FILE", lockFile]]),
        ),
      );

    // Assert
    expect(result).toEqual({
      exitedWhileHeld: false,
      exitedAfterRelease: true,
    });
  }, 15000);

  it("should make apply wait for jellarr.lock in the temp directory by default", async () => {
    // Act
    const result: { exitedWhileHeld: boolean; exitedAfterRelease: boolean } =
      await waitsWhileHeld(join(dir, "jellarr.lock"), () =>
        runCli(["apply", "--configFile", join(dir, "missing.yml")]),
      );

    // Assert
    expect(result).toEqual({
      exitedWhileHeld: false,
      exitedAfterRelease: true,
    });
  }, 15000);

  it("should not make dump wait for the lock", async () => {
    // Act
    const result: { exitedWhileHeld: boolean; exitedAfterRelease: boolean } =
      await waitsWhileHeld(join(dir, "jellarr.lock"), () =>
        runCli(["dump", "--baseUrl", "http://127.0.0.1:1"]),
      );

    // Assert
    expect(result.exitedWhileHeld).toBe(true);
  }, 15000);
});
