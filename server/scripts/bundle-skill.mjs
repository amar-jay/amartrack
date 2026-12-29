// Copies the agent skill and the CLI manual into server/skill so the npm package ships them.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const server = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(server, '../skills/amartrack');
const manual = resolve(server, '../docs/agent-cli.md');
const target = resolve(server, 'skill');
if (!existsSync(source) || !existsSync(manual)) {
  console.warn('bundle-skill: skill sources not found; skipping');
  process.exit(0);
}
rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
cpSync(source, target, { recursive: true });
writeFileSync(resolve(target, 'reference/cli.md'), agentManual(readFileSync(manual, 'utf8')));

/** The repo manual shows `npm run --silent cli --`; installed agents run `amartrack`. */
export function agentManual(text) {
  return text.replaceAll('npm run --silent cli -- ', 'amartrack ').replaceAll('npm run --silent cli --', 'amartrack');
}
