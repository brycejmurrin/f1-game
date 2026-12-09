// tools/shot/agent.mjs --vm honours --seed (#5674): the VM route used to drop it and boot game-vm's default ?seed=1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../../tools/shot/agent.mjs';
import { mkTmpDir } from '../helpers/tmp-dir.mjs';

async function vmBootOpts(argv, atmosphere = {}) {
  const booted = [];
  const stdout = [];
  const stderr = [];
  let exited = null;
  const apex = { go() {}, jump() {}, atmosphere: () => atmosphere };
  const processStub = { argv: ['node', 'agent.mjs', ...argv], exitCode: 0, exit: (code) => { exited = code; } };
  await main(argv, {
    process: processStub, console: { log: (line) => stdout.push(line), error: (line) => stderr.push(line) },
    createRequire: () => () => ({ createGame: async (opts) => { booted.push({ ...opts }); return { apex, close() {} }; } }),
    startStaticServer: () => assert.fail("browser route must not start for an invalid atmosphere option"),
    parseFlags: () => ({}),
  });
  return { booted, exited, stdout, stderr };
}

test('agent --vm boots the VM with the --seed it was given', async () => {
  const { booted, exited } = await vmBootOpts(['monza', 'atmosphere', '--vm', '--seed', '7']);
  assert.equal(exited, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(booted)), [{ track: 'monza', search: '?seed=7' }]);
});

test('agent --vm without --seed keeps the CLI default seed 1', async () => {
  const { booted } = await vmBootOpts(['spa', 'atmosphere', '--vm']);
  assert.equal(booted[0].search, '?seed=1');
});

test('agent rejects explicit invalid atmosphere options before VM or browser startup', async () => {
  const cases = [
    ["--weather", "snow"], ["--weather"], ["--weather="], ["--weather", ""],
    ["--tod=noon"], ["--tod"], ["--tod="], ["--tod", ""],
  ];
  for (const route of [[], ["--vm"]]) {
    for (const invalid of cases) {
      const { booted, exited, stderr } = await vmBootOpts(["monza", "atmosphere", ...invalid, ...route]);
      assert.equal(exited, 2, invalid.join(" "));
      assert.deepEqual(booted, []);
      assert.ok(stderr.some(line => line.startsWith(invalid[0].split("=")[0] + ": expected")), stderr.join("\n"));
    }
  }
});

test('agent keeps CLI rain and dusk, omitted defaults and raw storm mode', async () => {
  const defaults = await vmBootOpts(["monza", "atmosphere", "--vm"]);
  assert.equal(defaults.booted[0].wx, undefined);
  assert.equal(defaults.booted[0].tod, undefined);
  const staged = await vmBootOpts(["monza", "atmosphere", "--vm", "--weather=rain", "--tod", "dusk"]);
  assert.equal(staged.exited, 0);
  assert.equal(staged.booted[0].wx, "rain");
  assert.equal(staged.booted[0].tod, "dusk");
  const storm = await vmBootOpts(["monza", "atmosphere", "--vm", "--weather", "storm"]);
  assert.equal(storm.exited, 0);
  assert.equal(storm.booted[0].wx, "storm");
});

test('agent help --vm and car --vm reach createGame with the seed instead of being refused (#5296 W25)', async () => {
  const help = await vmBootOpts(['help', '--vm', '--seed', '7']);
  assert.notEqual(help.exited, 2, 'help --vm was refused');
  assert.deepEqual(help.booted.map((o) => o.search), ['?seed=7']);
  const car = await vmBootOpts(['monza', 'car', '--vm', '--seed', '3']);
  assert.notEqual(car.exited, 2, 'car --vm was refused');
  assert.equal(car.booted.length, 1);
  assert.equal(car.booted[0].search, '?seed=3');
  assert.ok(car.booted[0].track);
});

test('agent --vm output receipts count the UTF-8 bytes written to disk', async () => {
  const dir = mkTmpDir('apex-agent-output-');
  const out = join(dir, 'atmosphere.json');
  const atmosphere = { description: 'Dusk — 24°C' };
  const { stdout, exited } = await vmBootOpts(['monza', 'atmosphere', '--vm', '--out', out], atmosphere);
  const written = readFileSync(out);
  assert.equal(exited, 0);
  assert.deepEqual(JSON.parse(written), atmosphere);
  assert.deepEqual(JSON.parse(stdout[0]), { wrote: out, bytes: written.length, detail: 'summary' });
});
