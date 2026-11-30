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
