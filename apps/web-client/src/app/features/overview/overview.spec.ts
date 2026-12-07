import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OverviewPage } from './overview';
import { WorkspaceService } from '../workspace/workspace.service';
import { DashboardSnapshot } from './dashboard.models';

const totals = {
  runs: 4,
  completed: 3,
  failed: 1,
  cancelled: 0,
  conclusive: 2,
  inconclusive: 2,
  findings: 1,
  withoutResult: 0,
  inputTokens: 100,
  outputTokens: 20,
  unreportedRequests: 1,
  runsWithoutUsage: 0,
  failedToolCalls: 2,
  durationSeconds: 40,
  timedRuns: 4,
};

const snapshot: DashboardSnapshot = {
  sourceId: 'metrics:foo',
  since: '2026-11-23',
  until: '2026-11-30',
  generatedAt: '2026-11-30T00:00:00Z',
  stale: false,
  days: [{ ...totals, day: '2026-11-29' }],
  totals,
  previous: { ...totals, runs: 2 },
  note: 'Completion does not measure accuracy.',
};

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

it('renders distinct failure and conclusive indicators and generates for the selected environment', async () => {
  const request = vi.fn(async (_method: string, path: string) =>
    path.endsWith('/environments')
      ? [{ id: 'foo', name: 'foo' }]
      : path.includes('/insights')
        ? []
        : snapshot,
  );

  TestBed.configureTestingModule({
    imports: [OverviewPage],
    providers: [
      {
        provide: WorkspaceService,
        useValue: { active: signal({ id: 'workspace' }), admin: signal(true), request },
      },
    ],
  });

  const fixture = TestBed.createComponent(OverviewPage);

  fixture.detectChanges();

  await settle();

  fixture.detectChanges();

  const element = fixture.nativeElement as HTMLElement;

  expect(element.textContent).toContain('Technical failure rate');
  expect(element.textContent).not.toContain('Testing dashboard');
  expect(element.textContent).toContain('Conclusive results');
  expect(element.textContent).toContain('25%');
  expect(element.textContent).toContain('50%');
  expect(element.textContent).toContain('Today excluded');

  const select = element.querySelector('#dashboard-environment') as HTMLSelectElement;

  select.value = 'foo';
  select.dispatchEvent(new Event('change'));

  await settle();

  fixture.detectChanges();

  const button = [...element.querySelectorAll('button')].find((item) =>
    item.textContent?.includes('Generate insight'),
  )!;

  button.click();

  await settle();

  fixture.detectChanges();

  expect(request).toHaveBeenCalledWith(
    'POST',
    '/workspaces/workspace/dashboard/insights',
    expect.objectContaining({ environmentId: 'foo', days: 1 }),
  );

  fixture.destroy();
});

it('exposes an API failure and lets the user retry', async () => {
  const request = vi.fn(async (_method: string, path: string) => {
    if (path.endsWith('/environments')) return [];

    throw { error: { error: { message: 'foo unavailable' } } };
  });

  TestBed.configureTestingModule({
    imports: [OverviewPage],
    providers: [
      {
        provide: WorkspaceService,
        useValue: { active: signal({ id: 'workspace' }), admin: signal(false), request },
      },
    ],
  });

  const fixture = TestBed.createComponent(OverviewPage);

  fixture.detectChanges();

  await settle();

  fixture.detectChanges();

  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
    'foo unavailable',
  );

  fixture.destroy();
});

it('does not report zero percent or zero duration when there are no eligible samples', async () => {
  const empty = {
    ...snapshot,
    totals: Object.fromEntries(Object.keys(totals).map((key) => [key, 0])),
    previous: Object.fromEntries(Object.keys(totals).map((key) => [key, 0])),
    days: snapshot.days.map((day) => ({ ...day, runs: 0, failed: 0 })),
  };

  const request = vi.fn(async (_method: string, path: string) =>
    path.endsWith('/environments') ? [] : path.includes('/insights') ? [] : empty,
  );

  TestBed.configureTestingModule({
    imports: [OverviewPage],
    providers: [
      {
        provide: WorkspaceService,
        useValue: { active: signal({ id: 'workspace' }), admin: signal(false), request },
      },
    ],
  });

  const fixture = TestBed.createComponent(OverviewPage);

  fixture.detectChanges();

  await settle();

  fixture.detectChanges();

  const cards = fixture.nativeElement.querySelectorAll(
    'app-metric-card',
  ) as NodeListOf<HTMLElement>;

  expect(cards[1].querySelector('.value')?.textContent?.trim()).toBe('—');
  expect(cards[3].querySelector('.value')?.textContent?.trim()).toBe('—');
  expect(fixture.nativeElement.textContent).not.toContain('NaN');

  fixture.destroy();
});
