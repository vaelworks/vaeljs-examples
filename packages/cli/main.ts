import { red } from "vael:ansi";
import { dirname, resolve } from "vael:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { loadAppConfig } from "@vaelworks/shared/env";
import { errorMessage } from "@vaelworks/shared/validation";
import { parseArgs, printHelp } from "./args.ts";
import { runApiCommand } from "./commands/api.ts";
import { runLocalCommand } from "./commands/local.ts";

export async function runCli(argv: readonly string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (parsed.flags.help || parsed.command === "help") {
    printHelp();
    return 0;
  }

  const projectRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
  const config = loadAppConfig(projectRoot, {
    dbPath: typeof parsed.flags.db === "string" ? parsed.flags.db : undefined,
    sessionPath:
      typeof parsed.flags.session === "string" ? parsed.flags.session : undefined,
    apiUrl: typeof parsed.flags.api === "string" ? parsed.flags.api : undefined,
  });
  const asJson = Boolean(parsed.flags.json);

  if (config.apiUrl) {
    return runApiCommand(parsed, {
      apiUrl: config.apiUrl,
      sessionPath: config.sessionPath,
      asJson,
    });
  }

  return runLocalCommand(parsed, {
    dbPath: config.dbPath,
    sessionPath: config.sessionPath,
    jwtSecret: config.jwtSecret,
    encryptionKey: config.encryptionKey,
    asJson,
  });
}

const isEntry =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntry) {
  try {
    const code = await runCli(process.argv.slice(2));
    if (code !== 0) {
      process.exit(code);
    }
  } catch (err) {
    console.error(`${red("error:")} ${errorMessage(err)}`);
    process.exit(1);
  }
}
