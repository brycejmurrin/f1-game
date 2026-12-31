// capture-tools-agent.test.mjs — tools/shot/agent.mjs, imported and run through its real main() with injected collaborators.
// One of five per-tool files split from capture-tools-regressions.test.mjs (T1-10, #3043); no browser.
// It used to regex-strip agent.mjs's imports and run the text in a VM, so it passed while a real import broke.
// Now it imports the module (which runs nothing on import) and calls main() with stubbed browser collaborators;
// parseFlags is the real one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../../tools/shot/agent.mjs';

test('agent help boots once with the selected seed and measured startup budget', async () => {
  const calls = []; let cleaned = 0;
  const page = {
    goto: async (url) => calls.push(['goto', url]),
    waitForFunction: async (_fn, _args, options) => calls.push(['wait', options.timeout, options.polling]),
    evaluate: async () => ({ commands: ['help'] }),
  };
  const processStub = { argv: ['node', 'agent.mjs', 'help', '--seed', '0'], exitCode: 0,
    exit: (code) => { throw new Error(`unexpected exit ${code}`); } };
  await main(processStub.argv.slice(2), {
    process: processStub, console: { log() {}, error() {} },
    startStaticServer: async () => ({ url: 'http://fixture/' }),
    launchChromium: async () => ({ newPage: async () => page }),
    installProbeInit: async () => calls.push(['init']),
    chromiumArgsForBackend: () => [], sleep: async () => {},
    shutdown: async () => { cleaned++; },
  });
  assert.deepEqual(calls, [['init'], ['goto', 'http://fixture/?seed=0'], ['wait', 45000, 100]]);
  assert.equal(processStub.exitCode, 0);
  assert.equal(cleaned, 1);
});

// #16051: the bare-name `--near 20` form and the `--near=20` form must agree, and `scene --visible`
// (it reads the last drawn frame, like `visible`) is refused under --vm instead of returning a stale frame.
const runVmAgent = async (argv) => {
  const out = []; const err = [];
  const processStub = { argv: ['node', 'agent.mjs', ...argv], exitCode: 0,
    exit: (code) => { throw new Error(`exit ${code}`); } };
  let thrown = null;
  try {
    await main(argv, { process: processStub, console: { log: (s) => out.push(String(s)), error: (s) => err.push(String(s)) } });
  } catch (e) { thrown = e.message; }
  return { out: out.join('\n'), err: err.join('\n'), thrown };
};

test('agent query reads --near=, --from= and --to= like the spaced form', async () => {
  const spaced = await runVmAgent(['monza', 'query', '--vm', '--near', '150', '--limit', '1']);
  const eq = await runVmAgent(['monza', 'query', '--vm', '--near=150', '--limit', '1']);
  const matched = (r) => JSON.parse(r.out).matched;
  assert.ok(matched(spaced) > 0);
  assert.equal(matched(eq), matched(spaced));
  assert.equal(JSON.parse(eq.out).filter.near, 150);
  const win = await runVmAgent(['monza', 'query', '--vm', '--from=100', '--to=500', '--limit', '1']);
  assert.deepEqual([JSON.parse(win.out).filter.fromS, JSON.parse(win.out).filter.toS], [100, 500]);
});

test('agent scene --visible is refused under --vm', async () => {
  const r = await runVmAgent(['monza', 'scene', '--visible', '--vm']);
  assert.equal(r.thrown, 'exit 2');
  assert.match(r.err, /scene --visible/);
});
