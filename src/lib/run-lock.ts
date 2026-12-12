import { lock } from "proper-lockfile";

export async function withRunLock<T>(
  lockFile: string,
  fn: () => Promise<T>,
): Promise<T> {
  const release: () => Promise<void> = await lock(lockFile, {
    lockfilePath: lockFile,
    realpath: false,
    retries: { forever: true, maxTimeout: 1000, minTimeout: 100 },
  });

  try {
    return await fn();
  } finally {
    await release();
  }
}
