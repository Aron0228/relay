import { TestBed } from '@angular/core/testing';
import { MetricCard } from './metric-card';
import { DailyChart } from './daily-chart';

it('keeps percentage-point differences neutral and exposes the original comparison', () => {
  const fixture = TestBed.createComponent(MetricCard);

  fixture.componentRef.setInput('label', 'foo');
  fixture.componentRef.setInput('value', 25);
  fixture.componentRef.setInput('previous', 10);
  fixture.componentRef.setInput('percentagePoints', true);
  fixture.componentRef.setInput('suffix', '%');

  fixture.detectChanges();

  expect(fixture.nativeElement.textContent).toContain('+15 pp');
  expect(fixture.nativeElement.querySelector('.comparison p').textContent).toContain(
    'Previous period: 10%',
  );

  fixture.componentRef.setInput('previous', null);

  fixture.detectChanges();

  expect(fixture.nativeElement.textContent).toContain('No comparison baseline');

  fixture.destroy();
});

it('distinguishes a missing UTC bucket from a recorded zero and preserves exact dates', () => {
  const fixture = TestBed.createComponent(DailyChart);

  fixture.componentRef.setInput('data', {
    since: '2026-11-23',
    until: '2026-11-25',
    days: [{ day: '2026-11-23', runs: 0, failed: 0, inconclusive: 0 }],
  });

  fixture.detectChanges();

  const rows = fixture.nativeElement.querySelectorAll('tbody tr');

  expect(rows).toHaveLength(2);
  expect(rows[0].textContent).toContain('Nov 23, 2026');
  expect(rows[1].textContent).toContain('Unavailable');
  expect(fixture.nativeElement.querySelectorAll('.zero')).toHaveLength(1);
  expect(fixture.nativeElement.querySelectorAll('.missing')).toHaveLength(1);

  fixture.destroy();
});

it('keeps valid chart geometry while the mobile single-day plot is hidden', () => {
  let resize: ResizeObserverCallback;

  const observer = { observe: vi.fn(), disconnect: vi.fn(), unobserve: vi.fn() };

  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
        return observer;
      }
    },
  );

  const fixture = TestBed.createComponent(DailyChart);

  try {
    fixture.componentRef.setInput('data', {
      since: '2026-11-23',
      until: '2026-11-24',
      days: [{ day: '2026-11-23', runs: 5, failed: 2, inconclusive: 1 }],
    });

    fixture.detectChanges();

    const reportWidth = (width: number) => {
      resize([{ contentRect: { width } } as ResizeObserverEntry], observer);
      fixture.detectChanges();
    };

    const plot = fixture.nativeElement.querySelector('.plot');
    const svg = plot.querySelector('svg');

    expect(plot.classList.contains('compact-state')).toBe(true);

    reportWidth(320);

    for (const width of [0, 40, 44]) {
      reportWidth(width);

      expect(
        [...svg.querySelectorAll('rect')].map((rect) => Number(rect.getAttribute('width'))),
      ).toEqual([276, 32, 32]);
      expect(svg.getAttribute('viewBox')).toBe('0 0 320 190');
    }

    reportWidth(480);

    expect(svg.getAttribute('viewBox')).toBe('0 0 480 190');
  } finally {
    fixture.destroy();

    vi.unstubAllGlobals();
  }
});
