#!/usr/bin/env node
import { Command, Option } from "commander";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPipeline } from "../pipeline";
import { runDump } from "../dump";
import { withRunLock } from "../lib/run-lock";

interface ApplyOptions {
  configFile: string;
  lockFile: string;
}

interface DumpOptions {
  baseUrl: string;
}

const program: Command = new Command();

program
  .name("jellarr")
  .description("Declarative Jellyfin configuration applier");

program
  .command("apply", { isDefault: true })
  .description("Apply configuration to Jellyfin")
  .addOption(
    new Option("--configFile <path>", "path to config file").default(
      "config/config.yml",
    ),
  )
  .addOption(
    new Option("--lockFile <path>", "path to the run lock")
      .env("JELLARR_LOCK_FILE")
      .default(join(tmpdir(), "jellarr.lock")),
  )
  .action(async (opts: ApplyOptions): Promise<void> => {
    await withRunLock(opts.lockFile, () => runPipeline(opts.configFile));
    console.log("✅ jellarr apply complete");
  });

program
  .command("dump")
  .description("[EXPERIMENTAL] Dump existing Jellyfin configuration as YAML")
  .requiredOption("--baseUrl <url>", "Jellyfin server URL")
  .action(async (opts: DumpOptions): Promise<void> => {
    await runDump(opts.baseUrl);
  });

program.parseAsync().catch((err: unknown): void => {
  console.error(err);
  process.exit(1);
});
