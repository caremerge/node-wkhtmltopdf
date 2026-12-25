'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const wkhtmltopdf = require('../index.js');

const HTML = '<html><body><p>hello</p></body></html>';

function tmpPath(label) {
  return path.join(
    os.tmpdir(),
    `wkhtmltopdf-${label}-${process.pid}-${Math.random().toString(16).slice(2)}`
  );
}

function writeScript(body) {
  const file = tmpPath('cmd') + '.sh';
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

// Stand-in converter that prints each argument it receives as [arg].
const ARGV_COMMAND = writeScript('cat > /dev/null\nfor a in "$@"; do printf "[%s]" "$a"; done');

function render(options, command) {
  const previous = wkhtmltopdf.command;
  wkhtmltopdf.command = command;
  try {
    const stream = wkhtmltopdf(HTML, options);
    return new Promise((resolve) => {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('error', () => {});
      stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  } finally {
    wkhtmltopdf.command = previous;
  }
}

test.after(() => fs.unlinkSync(ARGV_COMMAND));

test('option names with shell metacharacters are rejected without running anything', async () => {
  const marker = tmpPath('marker');
  const script = writeScript(`printf x > ${marker}`);
  try {
    assert.throws(() => render({ ';': ['sh', '-c', `printf x > ${marker}`] }, 'true'), /Invalid wkhtmltopdf option name/);
    assert.throws(() => render({ ';': script }, 'true'), /Invalid wkhtmltopdf option name/);
    assert.throws(() => render({ 'a b': 'x' }, 'true'), /Invalid wkhtmltopdf option name/);
    assert.throws(() => render({ '$(id)': 'x' }, 'true'), /Invalid wkhtmltopdf option name/);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(marker, { force: true });
    fs.unlinkSync(script);
  }
});

test('options are passed to the converter as separate arguments', async () => {
  const output = await render({ pageSize: 'letter', marginTop: 10, T: '5mm', grayscale: true, noImages: false }, ARGV_COMMAND);
  assert.equal(output, '[--quiet][--page-size][letter][--margin-top][10][-T][5mm][--grayscale][-][-]');
});

test('option values, output paths and raw args are never interpreted by the shell', async () => {
  const payload = '"; printf injected; "$(printf injected)`printf injected`';

  assert.equal(
    await render({ title: payload, cookie: ['name', payload], output: payload }, ARGV_COMMAND),
    `[--quiet][--title][${payload}][--cookie][name][${payload}][-][${payload}]`
  );
  assert.equal(
    await render({ rawArgs: ['--title', payload, `; printf injected`] }, ARGV_COMMAND),
    `[--quiet][--title][${payload}][; printf injected]`
  );
});
