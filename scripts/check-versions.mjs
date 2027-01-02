// Checks that every place naming the version of DRef names the same one:
//
//   node scripts/check-versions.mjs            # the places agree with each other
//   node scripts/check-versions.mjs v1.2.3     # and with this tag
//
// The version of the specification is its own and is not looked at here.

import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const json = (path) => JSON.parse(read(path));
const found = [];
const add = (where, version) => found.push({ where, version: version ?? '(none found)' });

const pom = read('dref-java/pom.xml');
add('dref-java/pom.xml', pom.match(/<artifactId>dref-validator<\/artifactId>\s*<version>([^<]+)</)?.[1]);

const javaReadme = read('dref-java/README.md');
add('dref-java/README.md (Maven)',
  javaReadme.match(/<artifactId>dref-validator<\/artifactId>\s*<version>([^<]+)</)?.[1]);
add('dref-java/README.md (Gradle)', javaReadme.match(/dev\.dref:dref-validator:([^'"\s]+)/)?.[1]);

for (const folder of ['dref-ts', 'dref-react', 'dref-spec']) {
  add(`${folder}/package.json`, json(`${folder}/package.json`).version);
  const lock = json(`${folder}/package-lock.json`);
  add(`${folder}/package-lock.json`, lock.version);
  add(`${folder}/package-lock.json (packages[""])`, lock.packages['']?.version);
  if (folder !== 'dref-ts') {
    add(`${folder}/package-lock.json (packages["../dref-ts"])`, lock.packages['../dref-ts']?.version);
  }
}

const tag = process.argv[2];
const expected = tag === undefined ? found[0].version : tag.replace(/^v/, '');
const problems = found
  .filter(({ version }) => version !== expected)
  .map(({ where, version }) => `${where}: ${version}, not ${expected}`);

// Anything else (1.2.3-rc.1, 1.2.3-SNAPSHOT) would become npm's "latest", or be refused by Maven Central
if (!/^\d+\.\d+\.\d+$/.test(expected)) problems.push(`"${expected}" is not a version like 1.2.3`);
if (tag !== undefined && !tag.startsWith('v')) problems.push(`the tag "${tag}" does not start with v`);

if (problems.length > 0) {
  console.error(`The versions do not agree:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`${found.length} places${tag === undefined ? '' : ` and the tag ${tag}`} say ${expected}`);
