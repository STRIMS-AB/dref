// Packs the two npm packages as they are published, and tries them in an empty project:
//
//   node scripts/pack-npm.mjs <folder>     # writes validator.tgz and react.tgz there
//
// Here @dref/react takes the validator from the folder next to it ("file:../dref-ts"); what is
// published must ask for the published version instead. That is changed in a copy, never in the
// working tree. Build dref-ts and dref-react first.

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.argv[2] === undefined) {
  console.error('Usage: node scripts/pack-npm.mjs <folder>');
  process.exit(1);
}
const root = fileURLToPath(new URL('..', import.meta.url));
const out = resolve(process.argv[2]);
const work = mkdtempSync(join(tmpdir(), 'dref-pack-'));
const run = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

function pack(folder, name, change) {
  if (!existsSync(join(root, folder, 'dist', 'index.js'))) throw new Error(`${folder} is not built`);
  const copy = join(work, folder);
  mkdirSync(copy);
  for (const entry of ['dist', 'package.json', 'README.md', 'LICENSE', 'NOTICE']) {
    cpSync(join(root, folder, entry), join(copy, entry), { recursive: true });
  }
  const manifest = JSON.parse(readFileSync(join(copy, 'package.json'), 'utf8'));
  change(manifest);
  const local = Object.entries({ ...manifest.dependencies, ...manifest.peerDependencies })
    .filter(([, range]) => /^(file|link|workspace):/.test(range));
  if (local.length > 0) throw new Error(`${folder} depends on a local folder: ${JSON.stringify(local)}`);
  writeFileSync(join(copy, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const [{ filename }] = JSON.parse(run('npm', ['pack', '--json', '--ignore-scripts'], copy));
  renameSync(join(copy, filename), join(out, `${name}.tgz`));
  return manifest;
}

try {
  mkdirSync(out, { recursive: true });
  const validator = pack('dref-ts', 'validator', () => {});
  const react = pack('dref-react', 'react', (manifest) => {
    manifest.dependencies['@dref/validator'] = validator.version;
  });

  // An empty project that installs both and loads them. npm adds what they declare and nothing
  // else, so an import of something undeclared fails here
  const project = join(work, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'package.json'), '{ "private": true, "type": "module" }');
  run('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts',
    join(out, 'validator.tgz'), join(out, 'react.tgz')], project);
  run('node', ['--input-type=module', '-e',
    "for (const name of ['@dref/validator', '@dref/react']) if (Object.keys(await import(name)).length === 0) throw new Error(`${name} exports nothing`);"], project);
  if (existsSync(join(project, 'node_modules/@dref/react/node_modules'))) {
    throw new Error('@dref/react did not take the validator packed with it');
  }
  console.log(`${validator.name}@${validator.version} and ${react.name}@${react.version} (asks for ${validator.name} ${react.dependencies[validator.name]}) are in ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
