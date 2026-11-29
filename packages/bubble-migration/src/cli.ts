import { defaultDeps, runCommand } from './commands';

process.exitCode = await runCommand(process.argv.slice(2), defaultDeps());
