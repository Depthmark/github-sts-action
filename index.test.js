// Copyright 2026 Alexandre Delisle
// SPDX-License-Identifier: MIT

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

/** Run the action against a server that answers the exchange with `body`. */
async function runAction(body) {
  const server = http.createServer((req, res) => {
    res.end(JSON.stringify(req.url.startsWith('/oidc') ? { value: 'a.e30.c' } : body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sts-action-'));
  const file = (name) => path.join(dir, name);
  const read = (name) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), 'utf8') : '');
  try {
    const child = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
      env: {
        'INPUT_STS-URL': base,
        INPUT_SCOPE: 'org/repo',
        INPUT_IDENTITY: 'ci',
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x',
        ACTIONS_ID_TOKEN_REQUEST_URL: `${base}/oidc`,
        GITHUB_OUTPUT: file('output'),
        GITHUB_STATE: file('state'),
        GITHUB_STEP_SUMMARY: file('summary'),
      },
    });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk; });
    const code = await new Promise((resolve) => child.on('close', resolve));
    return { code, log, output: read('output'), state: read('state'), summary: read('summary') };
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
}

test('passes a valid token to the output and the state', async () => {
  const run = await runAction({ token: 'ghs_123_eyJh.eyJp.c2-_' });
  assert.strictEqual(run.code, 0, run.log);
  assert.match(run.output, /^token<<.+\nghs_123_eyJh\.eyJp\.c2-_\n/);
  assert.match(run.state, /^token<<.+\nghs_123_eyJh\.eyJp\.c2-_\n/);
});

for (const token of ['ghs_a\n::error::injected', 'ghs_a%0Ab', { a: 1 }, '', undefined]) {
  test(`rejects the malformed token ${JSON.stringify(token)}`, async () => {
    const run = await runAction({ token });
    assert.strictEqual(run.code, 1);
    assert.doesNotMatch(run.log, /injected|ghs_a/);
    assert.match(run.output, /^error-code<<.+\naction_invalid_response\n/);
    assert.strictEqual(run.state, '');
  });
}

test('keeps a server value on its own line of the job summary', async () => {
  const run = await runAction({ token: 'ghs_a', app: 'bot\n\n# Injected' });
  assert.doesNotMatch(run.summary, /^# Injected/m);
});
