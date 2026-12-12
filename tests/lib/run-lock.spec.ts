import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withRunLock } from "../../src/lib/run-lock";

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve: () => void) => {
    setTimeout(resolve, ms);
  });
}

describe("lib/run-lock", () => {
  let dir: string;
  let lockFile: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "jellarr-run-lock-"));
    lockFile = join(dir, "jellarr.lock");
  });

  afterEach(async () => {
    await rm(dir, { force: true, recursive: true });
  });

  it("should return the result of fn and free the lock afterwards", async () => {
    // Act
    const first: string = await withRunLock(lockFile, () =>
      Promise.resolve("first"),
    );
    const second: string = await withRunLock(lockFile, () =>
      Promise.resolve("second"),
    );

    // Assert
    expect(first).toBe("first");
    expect(second).toBe("second");
  });

  it("should make a second caller wait until the first one finishes", async () => {
    // Arrange
    const events: string[] = [];
    let finishFirst!: () => void;
    const firstHeld: Promise<void> = new Promise<void>(
      (resolve: () => void) => {
        finishFirst = resolve;
      },
    );

    // Act
    const first: Promise<void> = withRunLock(lockFile, async () => {
      events.push("first start");
      await firstHeld;
      events.push("first end");
    });
    await sleep(100);
    const second: Promise<void> = withRunLock(lockFile, () => {
      events.push("second start");
      return Promise.resolve();
    });
    await sleep(500);
    const eventsWhileFirstHeld: string[] = [...events];
    finishFirst();
    await Promise.all([first, second]);

    // Assert
    expect(eventsWhileFirstHeld).toEqual(["first start"]);
    expect(events).toEqual(["first start", "first end", "second start"]);
  });

  it("should free the lock when fn throws", async () => {
    // Arrange
    const failing: Promise<never> = withRunLock(lockFile, () =>
      Promise.reject(new Error("apply failed")),
    );

    // Act & Assert
    await expect(failing).rejects.toThrow("apply failed");
    await expect(
      withRunLock(lockFile, () => Promise.resolve("after failure")),
    ).resolves.toBe("after failure");
  }, 2000);

  it("should take over a lock whose holder was killed", async () => {
    // Arrange
    const holder: ChildProcess = spawn(
      join("node_modules", ".bin", "tsx"),
      [
        "-e",
        `import { withRunLock } from "./src/lib/run-lock";
         withRunLock(${JSON.stringify(lockFile)}, async () => {
           console.log("locked " + process.pid);
           setInterval(() => {}, 1000);
           await new Promise(() => {});
         });`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    const holderPid: number = await new Promise<number>(
      (resolve: (pid: number) => void) => {
        holder.stdout?.on("data", (data: Buffer) => {
          const match: RegExpMatchArray | null = /locked (\d+)/.exec(
            data.toString(),
          );
          if (match) resolve(Number(match[1]));
        });
      },
    );
    process.kill(holderPid, "SIGKILL");
    holder.kill("SIGKILL");
    const killedAt: number = Date.now();

    // Act & Assert
    await expect(
      withRunLock(lockFile, () => Promise.resolve("taken over")),
    ).resolves.toBe("taken over");
    expect(Date.now() - killedAt).toBeGreaterThan(5000);
  }, 30000);
});
