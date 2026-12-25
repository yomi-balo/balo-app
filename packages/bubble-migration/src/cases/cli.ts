import { runCasePlan } from './command';

const args = process.argv.slice(2);
process.exitCode = await runCasePlan(args[0] === '--' ? args.slice(1) : args);
