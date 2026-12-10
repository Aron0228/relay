import {mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {expect, it} from 'vitest';
import {PlaywrightInterface} from '../../workers/playwright.interface';

it('inventories visible navigation and controls without submitting forms', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'relay-surface-'));
  const visited: string[] = [];
  const server = createServer((request, response) => {
    if (request.url === '/favicon.ico') {
      response.writeHead(404).end();
      return;
    }
    visited.push(request.url ?? '');
    response.setHeader('content-type', 'text/html');
    response.end(
      request.url === '/'
        ? '<nav><a href="/catalog">Catalog</a><a href="/account">Account</a><a href="/logout">Sign out</a><a href="https://elsewhere.invalid/">External</a></nav><form action="/submit" method="post"><button>Submit</button></form>'
        : '<main><h1>Catalog</h1><input type="search" aria-label="Search catalog"></main>',
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const targetUrl =
    'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const browser = new PlaywrightInterface(
    {
      runId: 'smoke',
      scriptName: 'agent',
      videoDirectory: directory,
      exampleUrl: targetUrl,
      actionDelayMs: 0,
      agentInput: {targetUrl, prompt: 'Map available features'},
    },
    () => {},
  );
  try {
    await browser.start();
    const pages = await browser.inspectSurface(
      targetUrl,
      2,
      AbortSignal.timeout(10000),
    );
    expect(visited).toEqual(['/', '/catalog']);
    expect(pages[0].links).toEqual([
      {path: '/catalog', label: 'Catalog'},
      {path: '/account', label: 'Account'},
    ]);
    expect(pages[1].controls.join(' ')).toContain('Search catalog');
  } finally {
    await browser.close();
    server.close();
    await rm(directory, {recursive: true, force: true});
  }
}, 15000);
