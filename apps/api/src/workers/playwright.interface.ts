import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {isApprovedOrigin, normalizeTargetUrl} from '../ai/config';
import {
  Browser,
  BrowserContext,
  CDPSession,
  chromium,
  Page,
  Locator,
} from 'playwright';
import {WorkerInput, WorkerMessage} from './protocol';
import type {GeneralSurfacePage} from '../ai/general-testing';

export interface BrowserLocator {
  selector?: string;
  role?: string;
  name?: string;
}

export class PlaywrightInterface {
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private screencast?: CDPSession;
  private lastFrameAt = 0;

  constructor(
    private input: WorkerInput,
    private emit: (message: WorkerMessage) => void,
  ) {}

  async start(): Promise<void> {
    const target = this.input.agentInput
      ? new URL(normalizeTargetUrl(this.input.agentInput.targetUrl))
      : undefined;
    this.browser = await chromium.launch({
      headless: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
    this.context = await this.browser.newContext({
      viewport: {width: 1280, height: 720},
      recordVideo: {
        dir: this.input.videoDirectory,
        size: {width: 1280, height: 720},
      },
    });

    this.page = await this.context.newPage();
    if (target) {
      const origins = [target.origin];
      const protectNavigation = async (page: Page) => {
        const session = await this.context!.newCDPSession(page);

        session.on(
          'Fetch.requestPaused',
          ({
            requestId,
            request,
          }: {
            requestId: string;
            request: {url: string};
          }) => {
            const approved = isApprovedOrigin(new URL(request.url), origins);
            const command = approved
              ? 'Fetch.continueRequest'
              : 'Fetch.failRequest';
            const parameters = approved
              ? {requestId}
              : {requestId, errorReason: 'BlockedByClient'};

            session.send(command, parameters).catch(() => {});
          },
        );

        await session.send('Fetch.enable', {
          patterns: [{resourceType: 'Document', requestStage: 'Request'}],
        });
      };

      await protectNavigation(this.page);
      this.context.on('page', page => {
        protectNavigation(page).catch(() => page.close());
      });
    }

    this.page.setDefaultTimeout(10000);
    this.page.on('console', message =>
      this.event('browser.console', {
        type: message.type(),
        text: message.text(),
      }),
    );
    this.page.on('pageerror', error =>
      this.event('browser.error', {message: error.message}),
    );
    this.page.on('requestfailed', request =>
      this.event('browser.request_failed', {
        url: request.url(),
        error: request.failure()?.errorText,
      }),
    );
    this.screencast = await this.context.newCDPSession(this.page);
    this.screencast.on(
      'Page.screencastFrame',
      ({data, sessionId}: {data: string; sessionId: number}) => {
        this.screencast
          ?.send('Page.screencastFrameAck', {sessionId})
          .catch(() => {});

        if (Date.now() - this.lastFrameAt < 200) {
          return;
        }

        this.lastFrameAt = Date.now();
        this.emit({type: 'frame', data});
      },
    );

    await this.screencast.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 70,
      maxWidth: 1280,
      maxHeight: 720,
    });
    this.event('browser.started', {});
  }

  async navigate(
    url: string,
    requireSuccess = false,
    timeout?: number,
  ): Promise<void> {
    await this.perform('navigate', {url}, async () => {
      const response = await this.getPage().goto(url, {
        waitUntil: 'domcontentloaded',
        timeout,
      });

      if (requireSuccess && !response?.ok())
        throw new Error(
          `Preview is not ready (HTTP ${response?.status() ?? 'unavailable'})`,
        );
    });
  }

  async inspectSurface(
    targetUrl: string,
    maxPages: number,
    signal: AbortSignal,
  ): Promise<GeneralSurfacePage[]> {
    const target = new URL(targetUrl);
    const pending = [target];
    const seen = new Set([target.pathname]);
    const pages: GeneralSurfacePage[] = [];

    for (let index = 0; index < pending.length && index < maxPages; index++) {
      signal.throwIfAborted();
      const page = this.getPage();
      try {
        await this.navigate(pending[index].href, true, 6000);
        const current = new URL(page.url());
        if (!isApprovedOrigin(current, [target.origin])) continue;
        const root = page.locator('body');
        await root.waitFor({timeout: 3000});
        const snapshot = await root.ariaSnapshot({timeout: 3000});
        const controls = snapshot
          .split('\n')
          .filter(line =>
            /^\s*- (navigation|menu|menubar|menuitem|heading|link|button|tab|textbox|searchbox|combobox|checkbox|form)\b/.test(
              line,
            ),
          )
          .slice(0, 22)
          .map(line => line.slice(0, 120));
        const navigation = page.locator(
          'nav a:visible, [role="navigation"] a:visible, [role="menu"] a:visible, header a:visible',
        );
        const anchors = await navigation.evaluateAll(elements =>
          elements.slice(0, 60).map(element => ({
            href: element.getAttribute('href'),
            label: (
              element.getAttribute('aria-label') ??
              element.textContent ??
              ''
            )
              .trim()
              .slice(0, 120),
            ordinary:
              !element.hasAttribute('download') &&
              !element.hasAttribute('ping') &&
              !element.hasAttribute('data-method'),
          })),
        );
        const links = new Map<string, {path: string; label: string}>();
        for (const anchor of anchors) {
          if (!anchor.ordinary || !anchor.href || !anchor.label) continue;
          let url: URL;
          try {
            url = new URL(anchor.href, current);
          } catch {
            continue;
          }
          if (
            !isApprovedOrigin(url, [target.origin]) ||
            url.search ||
            url.hash ||
            !/^\/(?!\/)[^?#\\]*$/.test(url.pathname) ||
            url.pathname.length > 250 ||
            /(?:log.?out|sign.?out|delete|remove|unsubscribe|checkout)/i.test(
              anchor.label + ' ' + url.pathname,
            )
          )
            continue;
          links.set(JSON.stringify([url.pathname, anchor.label]), {
            path: url.pathname,
            label: anchor.label,
          });
          if (!seen.has(url.pathname) && pending.length < maxPages) {
            seen.add(url.pathname);
            pending.push(url);
          }
          if (links.size === 10) break;
        }
        const item = {
          path: current.pathname,
          controls,
          links: [...links.values()],
        };
        if (!pages.some(existing => existing.path === item.path))
          pages.push(item);
        this.event('planner.surface', item);
      } catch (error) {
        signal.throwIfAborted();
        this.event('planner.surface_unavailable', {
          path: pending[index].pathname,
          error: (error as Error).message,
        });
        if (index === 0)
          throw new Error('The planner could not inspect the landing page');
      }
    }

    if (!pages.length)
      throw new Error(
        'The planner did not observe a page in the configured environment',
      );
    return pages;
  }

  async fill(selector: string | BrowserLocator, value: string): Promise<void> {
    await this.perform('fill', {selector, value}, () =>
      this.locator(selector).fill(value),
    );
  }

  async click(selector: string | BrowserLocator): Promise<void> {
    await this.perform('click', {selector}, () =>
      this.locator(selector).click(),
    );
  }

  async press(selector: string | BrowserLocator, key: string): Promise<void> {
    await this.perform('press', {selector, key}, () =>
      this.locator(selector).press(key),
    );
  }

  async text(selector: string | BrowserLocator): Promise<string> {
    return this.locator(selector).innerText();
  }

  async captureScreenshot(id: string) {
    const directory = path.join(this.input.videoDirectory, 'screenshots');
    await mkdir(directory, {recursive: true});
    const file = path.join(directory, `${id}.jpg`);
    const buffer = await this.getPage().screenshot({
      path: file,
      type: 'jpeg',
      quality: 70,
      fullPage: false,
    });

    return {
      url: `data:image/jpeg;base64,${buffer.toString('base64')}`,
      detail: 'high' as const,
      file: `${this.input.runId}/screenshots/${id}.jpg`,
      pageUrl: this.getPage().url(),
    };
  }

  async snapshot(): Promise<string> {
    return this.getPage().locator('body').ariaSnapshot();
  }

  async observe(): Promise<string> {
    return `URL: ${this.getPage().url()}\n${await this.snapshot()}`;
  }

  private locator(target: string | BrowserLocator): Locator {
    if (typeof target === 'string') {
      return this.getPage().locator(target);
    }

    if (target.selector) {
      return this.getPage().locator(target.selector);
    }

    return this.getPage().getByRole(
      target.role as Parameters<Page['getByRole']>[0],
      {name: target.name, exact: true},
    );
  }

  async assertText(selector: string, expected: string): Promise<void> {
    const actual = await this.text(selector);

    if (!actual.includes(expected)) {
      throw new Error(
        `Expected ${selector} to contain ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
      );
    }

    this.event('assertion.passed', {selector, expected});
  }

  async close(): Promise<string | undefined> {
    const video = this.page?.video();

    try {
      await this.context?.close();

      if (video) {
        await video.saveAs(`${this.input.videoDirectory}/session.webm`);
        await video.delete();

        return `${this.input.runId}/session.webm`;
      }
    } finally {
      await this.browser?.close();
      this.event('browser.closed', {});
    }
  }

  async cancel(): Promise<void> {
    await this.context?.close();
  }

  private getPage(): Page {
    if (!this.page) {
      throw new Error('The browser session has not started');
    }

    return this.page;
  }

  private event(event: string, payload: Record<string, unknown>): void {
    this.emit({type: 'event', event, payload});
  }

  private async perform(
    action: string,
    payload: Record<string, unknown>,
    execute: () => Promise<unknown>,
  ): Promise<void> {
    this.event('action.started', {action, ...payload});
    await execute();
    this.emit({
      type: 'frame',
      data: (
        await this.getPage().screenshot({type: 'jpeg', quality: 70})
      ).toString('base64'),
    });
    this.event('action.completed', {action, ...payload});
    await this.getPage().waitForTimeout(this.input.actionDelayMs);
  }
}
