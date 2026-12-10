import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { RunDetail } from './run-detail';
import { ExecutionService } from './execution.service';
import { Run, RunEvent } from './execution.models';
import { ActivityTimeline } from './components/activity-timeline';

const run: Run = {
  id: 'bmo-run-123',
  title: 'Finn checks the shop',
  status: 'completed',
  cancelRequested: false,
  createdAt: '2026-10-18T09:00:00Z',
};

async function render(liveView: boolean, tools: RunEvent[] = [], failure?: Run) {
  const close = vi.fn();

  const api = {
    get: vi.fn().mockResolvedValue(failure ?? run),
    result: vi.fn().mockResolvedValue(
      failure
        ? null
        : {
            result: { verdict: 'failed', summary: 'The Candy Kingdom cart did not update.' },
          },
    ),
    media: vi.fn().mockReturnValue('/recording'),
    watch: vi.fn().mockImplementation((_id, _after, receive) => {
      receive({
        id: 'observation',
        sequence: 1,
        type: 'agent.activity',
        payload: { kind: 'observation', text: 'The cart is visible.' },
        createdAt: run.createdAt,
      });

      receive({
        id: 'message',
        sequence: 2,
        type: 'agent.activity',
        payload: { kind: 'message', text: 'I am checking the cart.' },
        createdAt: run.createdAt,
      });

      receive({
        id: 'bmo-metrics',
        sequence: 3,
        type: 'agent.metrics',
        createdAt: run.createdAt,
        payload: {
          failedToolCalls: 2,
          tokenUsage: {
            inputTokens: 120,
            outputTokens: 30,
            totalTokens: 150,
            reportedRequests: 2,
            unreportedRequests: 1,
          },
        },
      });

      for (const event of tools) receive(event);

      return close;
    }),
  };
  TestBed.configureTestingModule({
    imports: [RunDetail],
    providers: [
      provideRouter([]),
      { provide: ExecutionService, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { data: { liveView }, paramMap: convertToParamMap({ id: run.id }) } },
      },
    ],
  });

  const fixture = TestBed.createComponent(RunDetail);

  fixture.detectChanges();

  await fixture.whenStable();

  fixture.detectChanges();

  if (!liveView && !failure)
    await vi.waitFor(() => {
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('[data-verdict=failed]')?.textContent.trim()).toBe(
        'Failed',
      );
    });

  return { fixture, close, page: fixture.nativeElement as HTMLElement };
}

describe('Run and worker detail', () => {
  it('shows saved planner inspections even when the planner posted no agent messages', () => {
    const fixture = TestBed.createComponent(ActivityTimeline);
    fixture.componentRef.setInput('events', [
      {
        id: 'planner-visit',
        sequence: 1,
        type: 'planner.surface',
        payload: { path: '/catalog' },
        createdAt: run.createdAt,
      },
      {
        id: 'planner-visit-failed',
        sequence: 2,
        type: 'planner.surface_unavailable',
        payload: { path: '/help' },
        createdAt: run.createdAt,
      },
    ] satisfies RunEvent[]);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Page inspected');
    expect(text).toContain('/catalog');
    expect(text).toContain('Page inspection failed');
    expect(text).toContain('/help');
    expect(text).not.toContain('No agent activity reported');
  });

  it('keeps the original timeout ahead of evidence and the missing result in details on phones', async () => {
    vi.stubGlobal('innerWidth', 320);

    try {
      const { fixture, page } = await render(false, [], {
        ...run,
        stage: 'general_planning',
        status: 'failed',
        error: 'The operation was aborted due to timeout',
        startedAt: run.createdAt,
        endedAt: '2026-10-18T09:14:59Z',
      });

      expect(fixture.componentInstance.mobileHeaderTitle()).toBe('Run details');
      expect(page.querySelector('.historical-outcome')?.textContent).toContain(
        'The operation was aborted due to timeout',
      );
      expect(page.querySelector('.historical-outcome')?.textContent).not.toContain('Not reported');
      expect(page.querySelector('app-run-metrics')?.textContent).toContain('14m 59s');

      const technical = page.querySelector<HTMLDetailsElement>('details.metadata');

      expect(technical?.open).toBe(false);

      await vi.waitFor(() => {
        fixture.detectChanges();

        expect(technical?.textContent).toContain('Stage result');
        expect(technical?.textContent).toContain('Not reported');
      });

      fixture.destroy();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows persisted messages and observations without a verdict in worker mode', async () => {
    const { fixture, close, page } = await render(true);

    expect(page.textContent).toContain('Failed tool calls: 2');
    expect(page.textContent).toContain('Tokens used: 150 (partial)');
    expect(page.querySelector('.crumb a')?.getAttribute('href')).toBe('/workers');
    expect(page.textContent).toContain('The cart is visible.');
    expect(page.textContent).toContain('I am checking the cart.');
    expect(page.querySelector('.verdict-value')).toBeNull();
    expect(page.textContent).toContain('View the completed run');

    fixture.destroy();

    expect(close).toHaveBeenCalled();
  });

  it('shows the saved verdict and reason for a completed run', async () => {
    const { fixture, page } = await render(false);

    expect(page.textContent).toContain('Failed tool calls: 2');
    expect(page.querySelector('.crumb a')?.getAttribute('href')).toBe('/runs');
    expect(page.querySelector('h1')?.textContent).toBe(run.title);
    expect(page.querySelector('.outcome app-run-status')?.textContent).toContain('Completed');
    expect(page.querySelector('.outcome [data-verdict=failed]')?.textContent?.trim()).toBe(
      'Failed',
    );
    expect(page.textContent).toContain('The Candy Kingdom cart did not update.');

    fixture.destroy();
  });
  it('uses call IDs for interleaved invocations and preserves unmatched events', async () => {
    const tool = (sequence: number, type: string, payload: RunEvent['payload']): RunEvent => ({
      id: String(sequence),
      sequence,
      type: 'agent.tool_' + type,
      payload,
      createdAt: new Date(Date.parse(run.createdAt) + sequence * 100).toISOString(),
    });

    const first = { name: 'browserClick', callId: 'first' };
    const second = { name: 'browserClick', callId: 'second' };
    const { fixture, page } = await render(false, [
      tool(7, 'failed', { ...second, output: '{"error":"Element unavailable"}' }),
      tool(4, 'called', { ...first, arguments: '{"role":"button","name":"Add to cart"}' }),
      tool(5, 'called', second),
      tool(6, 'completed', { ...first, output: '{"observation":"Cart opened"}' }),
      tool(8, 'called', { name: 'customTool' }),
      tool(9, 'completed', { name: 'customTool', output: 'done' }),
      tool(10, 'called', { ...first, callId: 'ambiguous' }),
      tool(11, 'called', { ...first, callId: 'ambiguous' }),
      tool(12, 'completed', { ...first, callId: 'ambiguous' }),
    ]);

    const rows = [...page.querySelectorAll('app-activity-timeline summary.row')];

    expect(rows).toHaveLength(7);
    expect(rows[0].textContent).toContain('Add to cart');
    expect(rows[0].textContent).toContain('Completed');
    expect(rows[0].textContent).toContain('200 ms');
    expect(rows[1].textContent).toContain('Failed');
    expect(rows[1].parentElement?.textContent).toContain('Element unavailable');
    expect(rows[2].textContent).toContain('customTool');
    expect(rows[2].textContent).toContain('Incomplete');
    expect(rows[3].textContent).toContain('Completed');
    expect(
      rows.slice(4).map((row) => row.querySelector('.meta')?.textContent?.trim().split(/\s/)[0]),
    ).toEqual(['Incomplete', 'Incomplete', 'Completed']);
    expect(rows[0].parentElement?.querySelectorAll('.raw pre')).toHaveLength(2);

    const filter = page.querySelector<HTMLButtonElement>('.filters button:nth-child(2)');

    filter?.click();
    fixture.detectChanges();

    expect(page.querySelectorAll('app-activity-timeline summary.row')).toHaveLength(1);

    fixture.destroy();
  });
});
