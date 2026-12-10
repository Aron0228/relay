import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WorkspaceService } from './workspace.service';
import { WorkspaceManager } from './components/workspace-manager';
import { EnvironmentKnowledge } from './components/environment-knowledge';
import { SessionService } from '../auth/session.service';
import { GeneralTestingApi } from '../general-testing/general-testing.service';
import { GeneralTestingPage } from '../general-testing/general-testing';

it('starts a general test from the testing settings without a schedule', async () => {
  const task = {
    id: 'test-1',
    issueTitle: 'General test · Shop',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  const runNow = vi.fn().mockResolvedValue(task);
  const list = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([task]);
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideRouter([]),
      {
        provide: GeneralTestingApi,
        useValue: {
          schedules: vi.fn().mockResolvedValue([]),
          list,
          runNow,
        },
      },
    ],
  });
  const workspaces = TestBed.inject(WorkspaceService);
  workspaces.active.set({ id: 'candy', name: 'Candy Kingdom', role: 'member' });
  vi.spyOn(workspaces, 'environments').mockResolvedValue([
    { id: 'shop', name: 'Shop', baseUrl: 'https://example.com/', repositoryId: 'repository' },
    { id: 'preview', name: 'Preview', repositoryId: 'repository' },
  ]);

  const dialog = HTMLDialogElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(dialog, 'showModal');
  Object.defineProperty(dialog, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  const fixture = TestBed.createComponent(GeneralTestingPage);
  try {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const page = fixture.nativeElement as HTMLElement;
    const run = Array.from(page.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Run now',
    )!;
    run.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const select = page.querySelector<HTMLSelectElement>('.run-form select')!;
    expect(Array.from(select.options).map((option) => option.value)).toEqual(['', 'shop']);
    select.value = 'shop';
    page.querySelector<HTMLFormElement>('.run-form')!.requestSubmit();

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(runNow).toHaveBeenCalledExactlyOnceWith('candy', 'shop', '');
      expect(page.querySelector('.run-form')).toBeNull();
      const card = page.querySelector('.row.test');
      expect(card?.textContent).toContain(task.issueTitle);
      expect(card?.matches('button, a, [role=button], [tabindex]')).toBe(false);
    });
  } finally {
    fixture.destroy();
    if (descriptor) Object.defineProperty(dialog, 'showModal', descriptor);
    else Reflect.deleteProperty(dialog, 'showModal');
  }
});

it('copies a fresh workspace knowledge snapshot as formatted JSON', async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

  try {
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(EnvironmentKnowledge);
    fixture.componentRef.setInput('workspaceId', 'candy');
    fixture.componentRef.setInput('environments', []);
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    const button = page.querySelector<HTMLButtonElement>('app-action-row button')!;
    const snapshot = {
      workspace: { id: 'candy' },
      facts: [{ title: 'Candy Shop' }],
      patches: [],
      verifications: [],
    };

    button.click();
    const request = http.expectOne({ method: 'GET', url: '/api/workspaces/candy/knowledge' });
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    request.flush(snapshot);

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(writeText).toHaveBeenCalledWith(JSON.stringify(snapshot, null, 2));
      expect(page.querySelector('[role=status]')?.textContent).toContain('JSON copied');
    });
    http.verify();
  } finally {
    if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('clears workspace knowledge only after an administrator confirms', async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  const workspaces = TestBed.inject(WorkspaceService);
  workspaces.active.set({ id: 'candy', name: 'Candy Kingdom', role: 'member' });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(EnvironmentKnowledge);
  fixture.componentRef.setInput('workspaceId', 'candy');
  fixture.componentRef.setInput('environments', []);
  fixture.detectChanges();

  const section = fixture.nativeElement as HTMLElement;
  expect(section.querySelector('.clear-knowledge button')).toBeNull();

  workspaces.active.set({ id: 'candy', name: 'Candy Kingdom', role: 'admin' });
  fixture.detectChanges();
  const button = section.querySelector<HTMLButtonElement>('.clear-knowledge button')!;
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);

  try {
    button.click();
    http.expectNone('/api/workspaces/candy/knowledge');

    button.click();
    const request = http.expectOne({ method: 'DELETE', url: '/api/workspaces/candy/knowledge' });
    fixture.detectChanges();
    expect(button.disabled).toBe(true);
    request.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(section.querySelector('.clear-knowledge [role=status]')?.textContent).toContain(
        'Workspace knowledge cleared.',
      );
    });
    http.verify();
  } finally {
    confirm.mockRestore();
  }
});

it('groups settings into accessible tabs and preserves a draft when switching', async () => {
  TestBed.configureTestingModule({
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  });
  TestBed.inject(WorkspaceService).active.set({
    id: 'candy',
    name: 'Candy Kingdom',
    role: 'admin',
    isOwner: true,
  });
  TestBed.inject(SessionService).profile.set({
    id: 'jake',
    avatarUrl: 'https://avatars.githubusercontent.com/u/456',
  });

  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(WorkspaceManager);

  fixture.componentRef.setInput('settings', true);

  fixture.detectChanges();

  http.expectOne('/api/workspaces/candy/members').flush([
    {
      userId: 'finn',
      username: 'Finn',
      role: 'admin',
      isOwner: true,
      avatarUrl: 'https://avatars.githubusercontent.com/u/123',
    },
    { userId: 'jake', username: 'Jake', role: 'member' },
  ]);

  await Promise.resolve();
  await Promise.resolve();

  http.expectOne('/api/workspaces/candy/environments').flush([]);

  await Promise.resolve();
  await Promise.resolve();

  http.expectOne('/api/workspaces/candy/invitations').flush([]);

  await fixture.whenStable();

  fixture.detectChanges();

  const page = fixture.nativeElement as HTMLElement;
  const name = page.querySelector<HTMLInputElement>('input[name=name]')!;

  name.value = 'Candy Kingdom Revisited';
  name.dispatchEvent(new Event('input'));

  fixture.detectChanges();

  const members = page.querySelector<HTMLButtonElement>('#workspace-settings-tab-members')!;

  members.click();

  fixture.detectChanges();

  expect(members.getAttribute('aria-selected')).toBe('true');
  expect(page.querySelector<HTMLElement>('#workspace-settings-general')!.hidden).toBe(true);
  expect(page.querySelector<HTMLElement>('#workspace-settings-members')!.hidden).toBe(false);
  expect(page.querySelector('#workspace-settings-members')!.textContent).toContain('Finn');

  const memberAvatar = page.querySelector<HTMLImageElement>('.member-avatar img')!;

  expect(memberAvatar.getAttribute('src')).toBe('https://avatars.githubusercontent.com/u/123');
  expect(page.querySelectorAll('.member-avatar img')[1]?.getAttribute('src')).toBe(
    'https://avatars.githubusercontent.com/u/456',
  );
  expect(memberAvatar.hasAttribute('crossorigin')).toBe(false);

  memberAvatar.dispatchEvent(new Event('error'));

  fixture.detectChanges();

  expect(memberAvatar.hidden).toBe(true);
  expect(page.querySelector('.member-avatar span')?.textContent?.trim()).toBe('F');

  members.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

  fixture.detectChanges();

  expect(
    page.querySelector('#workspace-settings-tab-environments')!.getAttribute('aria-selected'),
  ).toBe('true');

  page
    .querySelector('#workspace-settings-tab-environments')!
    .dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));

  fixture.detectChanges();

  expect(page.querySelector<HTMLElement>('#workspace-settings-general')!.hidden).toBe(false);
  expect(name.value).toBe('Candy Kingdom Revisited');
  expect(page.querySelector('#workspace-settings-members')!.textContent).toContain('Owner');
  expect(page.textContent).not.toContain('Leave workspace');
  expect(page.querySelector('#workspace-settings-members')!.textContent).not.toContain(
    'Make member',
  );

  const environments = page.querySelector<HTMLButtonElement>(
    '#workspace-settings-tab-environments',
  )!;

  environments.click();

  fixture.detectChanges();

  expect(page.querySelector('input[name=baseUrl]')).toBeNull();

  const create = Array.from(page.querySelectorAll<HTMLButtonElement>('button')).find(
    (button) => button.textContent?.trim() === 'New environment',
  )!;

  create.click();
  http.expectOne('/api/workspaces/candy/github').flush({ repositories: [] });

  fixture.detectChanges();

  expect(page.querySelector('app-workspace-side-panel input[name=baseUrl]')).not.toBeNull();
  expect(page.querySelector('app-workspace-side-panel')!.textContent).not.toContain('Cancel');

  page.querySelector<HTMLButtonElement>('[aria-label="Close panel"]')!.click();

  fixture.detectChanges();

  expect(page.querySelector('app-workspace-side-panel')).toBeNull();

  members.click();

  fixture.detectChanges();

  Array.from(page.querySelectorAll<HTMLButtonElement>('button'))
    .find((button) => button.textContent?.trim() === 'Invite member')!
    .click();

  fixture.detectChanges();

  expect(page.querySelector('app-workspace-side-panel label')!.textContent).toContain('E-mail');
  expect(page.querySelector('app-workspace-side-panel [title]')!.getAttribute('title')).toContain(
    'verified on your GitHub account',
  );
  expect(page.querySelector('app-workspace-side-panel')!.textContent).not.toContain('Cancel');
  http.verify();
  fixture.destroy();
});
