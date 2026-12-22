import { runExperts } from './command';

const args = process.argv.slice(2);
process.exitCode = await runExperts(args[0] === '--' ? args.slice(1) : args);
