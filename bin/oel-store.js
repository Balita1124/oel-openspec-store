#!/usr/bin/env node
/**
 * oel-store — installs pinned developer tooling from this store into OEL projects.
 *
 * The store owns the version pin. Consumer projects never install tooling
 * directly from npm; they receive it from here and get a receipt recording
 * exactly what was applied.
 *
 * Usage:
 *   oel-store list
 *   oel-store install <artifact> --consumer <name>
 *   oel-store install <artifact> --target <path>
 *   oel-store status [--consumer <name>]
 *
 * Flags:
 *   --dry-run   Print what would run without touching the target.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STORE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_PATH = path.join(STORE_ROOT, 'registry', 'artifacts.json');
const RECEIPT_NAME = '.oel-store.json';

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

function readRegistry() {
  if (!fs.existsSync(REGISTRY_PATH)) fail(`registry not found at ${REGISTRY_PATH}`);
  return JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
}

/** Parse `--flag value` pairs and positional args. */
function parseArgv(argv) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(argv[i]);
    }
  }
  return { flags, positional };
}

/** Compare a semver string against a `>=x.y.z` range. Only the form we pin against. */
function satisfiesMinimum(version, range) {
  const min = range.replace(/^>=/, '').trim();
  const toParts = (v) => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const [a, b, c] = toParts(version);
  const [x, y, z] = toParts(min);
  if (a !== x) return a > x;
  if (b !== y) return b > y;
  return c >= z;
}

/**
 * Resolve the vendored CLI and assert the installed version matches the pin.
 * A drifted pin is a hard error: silently shipping a different version than
 * the registry claims is exactly what this store exists to prevent.
 */
function resolveArtifactBin(artifact) {
  // Resolved by path rather than require.resolve: packages with an `exports`
  // map (openspec has one) refuse to expose ./package.json as a subpath.
  const pkgDir = path.join(STORE_ROOT, 'node_modules', ...artifact.package.split('/'));
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    fail(`${artifact.package} is not vendored. Run \`npm install\` in ${STORE_ROOT}`);
  }

  const installed = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')).version;
  if (installed !== artifact.version) {
    fail(
      `version drift: registry pins ${artifact.package}@${artifact.version} ` +
        `but ${installed} is installed. Reconcile package.json and the registry.`
    );
  }

  const binPath = path.join(path.dirname(pkgJsonPath), artifact.bin);
  if (!fs.existsSync(binPath)) fail(`artifact bin missing at ${binPath}`);
  return { binPath, installed };
}

function resolveTarget(flags, registry) {
  if (flags.target && flags.consumer) fail('pass --target or --consumer, not both');

  if (flags.consumer) {
    const consumer = registry.consumers?.[flags.consumer];
    if (!consumer) {
      const known = Object.keys(registry.consumers ?? {}).join(', ') || 'none';
      fail(`unknown consumer "${flags.consumer}". Known: ${known}`);
    }
    return { name: flags.consumer, dir: path.resolve(STORE_ROOT, consumer.path) };
  }

  if (typeof flags.target === 'string') {
    const dir = path.resolve(flags.target);
    return { name: path.basename(dir), dir };
  }

  fail('missing --consumer <name> or --target <path>');
}

function writeReceipt(targetDir, artifactName, artifact, installedVersion, argsUsed) {
  const receiptPath = path.join(targetDir, RECEIPT_NAME);
  const receipt = fs.existsSync(receiptPath)
    ? JSON.parse(fs.readFileSync(receiptPath, 'utf8'))
    : { schemaVersion: 1, store: '@oel/openspec-store', artifacts: {} };

  receipt.artifacts[artifactName] = {
    package: artifact.package,
    version: installedVersion,
    installedAt: new Date().toISOString(),
    // The absolute target path is elided: receipts are committed, and an
    // a machine-specific path would differ per developer for no benefit.
    command: argsUsed.map((arg) => (arg === targetDir ? '<target>' : arg)).join(' '),
    produces: artifact.produces ?? [],
  };

  fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  return receiptPath;
}

function cmdList(registry) {
  console.log('Artifacts:');
  for (const [name, a] of Object.entries(registry.artifacts)) {
    console.log(`  ${name.padEnd(12)} ${a.package}@${a.version}  ${a.description}`);
  }
  console.log('\nConsumers:');
  for (const [name, c] of Object.entries(registry.consumers ?? {})) {
    console.log(`  ${name.padEnd(14)} ${c.path}  [${c.artifacts.join(', ')}]`);
  }
}

function cmdStatus(registry, flags) {
  const names = flags.consumer ? [flags.consumer] : Object.keys(registry.consumers ?? {});
  for (const name of names) {
    const consumer = registry.consumers?.[name];
    if (!consumer) fail(`unknown consumer "${name}"`);
    const receiptPath = path.resolve(STORE_ROOT, consumer.path, RECEIPT_NAME);
    if (!fs.existsSync(receiptPath)) {
      console.log(`${name}: no artifacts installed`);
      continue;
    }
    const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
    for (const [artifactName, entry] of Object.entries(receipt.artifacts)) {
      const pinned = registry.artifacts[artifactName]?.version;
      const drift = pinned && pinned !== entry.version ? `  (store now pins ${pinned})` : '';
      console.log(`${name}: ${artifactName}@${entry.version}  installed ${entry.installedAt}${drift}`);
    }
  }
}

function cmdInstall(registry, positional, flags) {
  const artifactName = positional[0];
  if (!artifactName) fail('missing artifact name. Try `oel-store list`');

  const artifact = registry.artifacts[artifactName];
  if (!artifact) {
    fail(`unknown artifact "${artifactName}". Known: ${Object.keys(registry.artifacts).join(', ')}`);
  }

  const required = artifact.engines?.node;
  if (required && !satisfiesMinimum(process.version, required)) {
    fail(`${artifactName} requires node ${required}, running ${process.version}`);
  }

  const target = resolveTarget(flags, registry);
  if (!fs.existsSync(target.dir)) fail(`target does not exist: ${target.dir}`);
  if (!fs.statSync(target.dir).isDirectory()) fail(`target is not a directory: ${target.dir}`);

  const { binPath, installed } = resolveArtifactBin(artifact);
  const args = [artifact.install.command, target.dir, ...artifact.install.args];

  console.log(`\n=> ${artifactName}@${installed} -> ${target.name} (${target.dir})`);

  if (flags['dry-run']) {
    console.log(`   dry-run: node ${binPath} ${args.join(' ')}`);
    return;
  }

  const result = spawnSync(process.execPath, [binPath, ...args], {
    stdio: 'inherit',
    cwd: target.dir,
    // The vendored CLI prints a completions hint and animations otherwise.
    env: { ...process.env, CI: 'true' },
  });

  if (result.error) fail(`failed to launch artifact: ${result.error.message}`);
  if (result.status !== 0) fail(`${artifactName} install exited with code ${result.status}`);

  const receiptPath = writeReceipt(target.dir, artifactName, artifact, installed, args);
  console.log(`   receipt: ${receiptPath}`);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const { flags, positional } = parseArgv(rest);
  const registry = readRegistry();

  switch (command) {
    case 'list':
      return cmdList(registry);
    case 'status':
      return cmdStatus(registry, flags);
    case 'install':
      return cmdInstall(registry, positional, flags);
    default:
      console.log('Usage: oel-store <list|install|status> [options]');
      console.log('  oel-store install <artifact> --consumer <name> [--dry-run]');
      process.exit(command ? 1 : 0);
  }
}

main();
