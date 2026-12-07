import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Investigation, IssueRun, IssueRunGroup } from '../issue.models';
import { ExecutionHistory } from './execution-history';

const task: Investigation = {
  id: 'latest',
  status: 'completed',
  outcome: 'inconclusive',
  cancelRequested: false,
  feedbackStatus: 'sent',
  feedbackAttempts: 1,
  createdAt: '2026-12-01T10:00:00Z',
  endedAt: '2026-12-01T10:10:00Z',
};

const run: IssueRun = {
  id: 'reproduction-first',
  stage: 'reproduction',
  attempt: 1,
  title: 'Reproduction attempt 1',
  status: 'completed',
  cancelRequested: false,
  createdAt: task.createdAt,
  result: { verdict: 'not_reproduced', summary: '', steps: [], observations: [] },
};

function render(groups: IssueRunGroup[], verification = false) {
  TestBed.configureTestingModule({ imports: [ExecutionHistory], providers: [provideRouter([])] });

  const fixture = TestBed.createComponent(ExecutionHistory);

  fixture.componentRef.setInput('groups', groups);
  fixture.componentRef.setInput('verification', verification);

  fixture.detectChanges();

  return { fixture, page: fixture.nativeElement as HTMLElement };
}

describe('ExecutionHistory', () => {
  it('discloses attempts independently of the overall result and preserves disclosure when data refreshes', () => {
    const groups = [
      {
        investigation: task,
        runs: [
          run,
          { ...run, id: 'reproduction-second', attempt: 2, status: 'failed', result: null },
          { ...run, id: 'step', stage: 'step_verification', result: null },
        ] satisfies IssueRun[],
      },
      {
        investigation: {
          ...task,
          id: 'older',
          createdAt: '2026-11-30T10:00:00Z',
          outcome: 'reproduced',
        },
        runs: [],
      },
    ];

    const { fixture, page } = render(groups);
    const [latest, older] = page.querySelectorAll('.record');

    expect(latest.querySelector('h3')?.textContent).toBe('Uncertain');
    expect(latest.textContent).toContain('Not reproduced');
    expect(latest.textContent).toContain('Execution failed');
    expect(latest.querySelectorAll('.stage')).toHaveLength(2);
    expect(latest.querySelectorAll('.attempt')).toHaveLength(3);
    expect(latest.querySelector('.attempt')?.getAttribute('href')).toBe('/runs/reproduction-first');
    expect(older.textContent).toContain('No stage runs recorded');
    expect(older.querySelector('.disclosure')).toBeNull();

    const viewResult = vi.fn();

    fixture.componentInstance.viewResult.subscribe(viewResult);

    const toggle = latest.querySelector<HTMLButtonElement>('.disclosure')!;

    toggle.click();

    fixture.detectChanges();
    fixture.componentRef.setInput(
      'groups',
      groups.map((group) => ({ ...group })),
    );
    fixture.detectChanges();

    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(latest.querySelector('.attempt')).toBeNull();
    expect(viewResult).not.toHaveBeenCalled();

    older.querySelector<HTMLButtonElement>('.result-action')!.click();

    expect(viewResult).toHaveBeenCalledWith('older');
  });

  it('shows captured PR context and keeps the overall outcome separate from an inconclusive stage', () => {
    const { page } = render(
      [
        {
          investigation: {
            ...task,
            outcome: 'fixed',
            headSha: '2f4d8ca392c45600b43',
            targetUrl: 'https://preview.example.test/checkout',
          },
          runs: [
            {
              ...run,
              stage: 'fix_verification',
              result: { ...run.result!, verdict: 'inconclusive' },
            },
          ],
        },
      ],
      true,
    );

    expect(page.querySelector('h2')?.textContent).toContain('Verification history');
    expect(page.querySelector('h3')?.textContent).toBe('Fixed');
    expect(page.textContent).toContain('Inconclusive');
    expect(page.textContent).toContain('2f4d8ca3');
    expect(page.textContent).toContain('preview.example.test');
    expect(page.querySelector('.sequence')).toBeNull();
  });
});
