import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import type { ElectronApplication, Page } from 'playwright'

export const proofFixture = `<form id="fixture-form" style="width:280px;height:280px;padding:16px">
  <p>Fixture form label</p>
  <input id="fixture-input" value="synthetic-secret" autocomplete="off">
  <textarea id="fixture-textarea">synthetic-textarea-secret</textarea>
</form>
<button id="fixture-permissions">Ask for browser permissions</button>
<iframe id="fixture-frame" srcdoc="<button>synthetic-frame-content</button>" style="display:block;width:140px;height:50px"></iframe>
<div id="fixture-shadow" style="width:140px;height:30px"></div>
<script>
  window.fixtureReady = (async () => {
    document.querySelector('#fixture-shadow').attachShadow({mode:'closed'}).innerHTML =
      '<button style="width:100%;height:100%">synthetic-shadow-content</button>';
    const nested = document.createElement('webview');
    const globals = [typeof require, typeof process, typeof ipcRenderer, typeof electron, typeof review];
    try {
      if (typeof review !== 'undefined') await review.load();
      else if (typeof ipcRenderer !== 'undefined') await ipcRenderer.invoke('review:load');
      else if (typeof require !== 'undefined') await require('electron').ipcRenderer.invoke('review:load');
      else throw new Error('No IPC bridge');
      return { globals, nestedWebview: typeof nested.getWebContentsId, privileged: 'reachable' };
    } catch {
      return { globals, nestedWebview: typeof nested.getWebContentsId, privileged: 'blocked' };
    }
  })();
  document.querySelector('#fixture-permissions').addEventListener('click', () => {
    const position = Promise.withResolvers();
    navigator.geolocation.getCurrentPosition(() => position.resolve(0), error => position.resolve(error.code));
    window.fixturePermissions = Promise.all([
      position.promise,
      Notification.requestPermission(),
      navigator.permissions.query({ name: 'geolocation' }).then(status => status.state),
      navigator.permissions.query({ name: 'clipboard-read' }).then(status => status.state),
    ]);
  });
</script>`

export async function listenForGuestPreferences(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const shell = BrowserWindow.getAllWindows()[0].webContents
    shell.once('will-attach-webview', (_event, prefs) => {
      Object.assign(shell, { fixtureGuestPreferences: {
        nodeIntegration: prefs.nodeIntegration, contextIsolation: prefs.contextIsolation,
        sandbox: prefs.sandbox, webSecurity: prefs.webSecurity, webviewTag: prefs.webviewTag
      } })
    })
  })
}

export async function assertGuestIsolation(app: ElectronApplication, page: Page, result: unknown): Promise<void> {
  assert(result && typeof result === 'object' && 'globals' in result && 'nestedWebview' in result && 'privileged' in result)
  assert.deepEqual(result.globals, Array(5).fill('undefined'))
  assert.equal(result.nestedWebview, 'undefined')
  const preferences = await app.evaluate(({ BrowserWindow }) => Reflect.get(BrowserWindow.getAllWindows()[0].webContents, 'fixtureGuestPreferences'))
  assert.deepEqual(preferences, { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false })
  console.log('PASS guest enables isolation and web security without Node or nested webviews')
  assert.equal(result.privileged, 'blocked')
  assert.equal(await page.evaluate(async () => (await window.review.load()).state.panes.length), 1)
  console.log('PASS fixture page cannot invoke privileged IPC exposed to the shell')
}

export async function assertCaptureProtocol(app: ElectronApplication, data: string, name: string): Promise<void> {
  const unowned = '00000000-0000-4000-8000-000000000000.png'
  const png = await readFile(join(data, 'captures', name))
  await writeFile(join(data, 'captures', unowned), png)
  await writeFile(join(data, 'captures', 'fixture.txt'), 'synthetic non-image')
  await writeFile(join(data, 'outside.png'), png)
  const requests = [name, unowned, 'fixture.txt', '../outside.png', '..%2Foutside.png']
  const [known, ...refused] = await app.evaluate(async ({ session }, names) => Promise.all(names.map(async name => {
    const response = await session.defaultSession.fetch(`review-capture://capture/${name}`)
    return { status: response.status, firstBytes: Buffer.from(await response.arrayBuffer()).subarray(0, 8).toString('hex') }
  })), requests)
  assert.deepEqual(known, { status: 200, firstBytes: '89504e470d0a1a0a' })
  assert.deepEqual(refused.map(response => response.status), [404, 404, 404, 404])
  console.log('PASS capture protocol serves known PNGs and refuses unknown files, non-PNGs and traversal')
}

export async function withSelfSignedFixture(data: string, check: (url: string) => Promise<void>): Promise<void> {
  const key = join(data, 'fixture-key.pem')
  const cert = join(data, 'fixture-cert.pem')
  await promisify(execFile)('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=app.example.test',
    '-addext', 'subjectAltName=DNS:app.example.test', '-keyout', key, '-out', cert
  ])
  let requests = 0
  const server = createServer({ key: await readFile(key), cert: await readFile(cert) }, (_request, response) => {
    requests++
    response.end('Synthetic HTTPS fixture')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert(address && typeof address !== 'string')
    await check(`https://app.example.test:${address.port}/`)
    assert.equal(requests, 0, 'The rejected TLS connection must not send an HTTP request')
  } finally {
    const closing = Promise.withResolvers<void>()
    server.close(error => error ? closing.reject(error) : closing.resolve())
    await closing.promise
  }
  console.log('PASS guests reject self-signed HTTPS with a certificate authority error')
}

export async function assertLocalRequests(log: string, origin: string, data: string): Promise<void> {
  // The launch-time Chromium log covers the shell, guest partitions and background sessions.
  // Do not scope the parser to a session or protocol that might hide unapproved destinations.
  const { constants, events } = JSON.parse(await readFile(log, 'utf8')) as {
    constants: { logEventTypes: { URL_REQUEST_START_JOB: number } }
    events: { type: number; params?: { url?: string } }[]
  }
  const requestType = constants.logEventTypes.URL_REQUEST_START_JOB
  assert.equal(typeof requestType, 'number')
  const urls = new Set(events.filter(event => event.type === requestType).flatMap(event => event.params?.url ? [event.params.url] : []))
  assert(urls.has(`${origin}/proof`), 'Chromium log must include the fixture navigation')
  const localRoots = [resolve('out/renderer'), join(data, 'captures')].map(path => pathToFileURL(path + sep).href)
  const unexpected = [...urls].flatMap(href => {
    const url = new URL(href)
    if (url.origin === origin || (url.protocol === 'review-capture:' && url.host === 'capture') ||
      (url.protocol === 'file:' && localRoots.some(root => href.startsWith(root)))) return []
    // Print destinations, not request paths, query strings, headers, or local filenames.
    return [url.host ? `${url.protocol}//${url.host}` : url.protocol]
  })
  assert.deepEqual([...new Set(unexpected)], [], 'Unexpected Chromium request destinations, including background requests')
  console.log('PASS built app startup, browsing, capture and hand-off make no non-fixture network requests')
}

export async function readLinkMenu(app: ElectronApplication, rightClick: () => Promise<void>, choice?: [string, string]): Promise<string[]> {
  await app.evaluate(({ Menu, BrowserWindow }, choice) => {
    const popup = Menu.prototype.popup
    const observed = Promise.withResolvers<string[]>()
    Object.assign(Menu, { fixtureMenuLabels: observed.promise })
    const timer = setTimeout(() => {
      Menu.prototype.popup = popup
      observed.reject(new Error('Right-click did not open a native guest link menu'))
    }, 5000)
    void observed.promise.catch(() => undefined)
    // Inspect or select an item from the native menu built for the real right-click.
    Menu.prototype.popup = function (this: Electron.Menu) {
      Menu.prototype.popup = popup
      clearTimeout(timer)
      const parent = this.items.find(item => item.label === choice?.[0])
      const selected = parent?.submenu?.items.find(item => item.label === choice?.[1])
      if (selected) {
        const window = BrowserWindow.getAllWindows()[0]
        Reflect.apply(selected.click, selected, [{}, window, window.webContents])
      } else if (choice) {
        observed.reject(new Error('Native menu did not offer the requested session.'))
        return
      }
      observed.resolve(this.items.map(item => item.label))
    }
  }, choice)
  await rightClick()
  return await app.evaluate(({ Menu }) => Reflect.get(Menu, 'fixtureMenuLabels'))
}
