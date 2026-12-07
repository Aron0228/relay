import { Component, input, computed } from '@angular/core';
import { DecimalPipe } from '@angular/common';

@Component({
  selector: 'app-metric-card',
  imports: [DecimalPipe],
  template: `
    <div class="metric-label">
      {{ label() }}
      <details class="help">
        <summary [attr.aria-label]="'About ' + label()">?</summary>
        <div>{{ description() }}</div>
      </details>
    </div>
    <div class="value">
      @if (value() !== null) {
        {{ value() | number: '1.0-1' }}<span>{{ suffix() }}</span>
      } @else {
        <span class="unavailable" aria-label="Unavailable">—</span>
      }
    </div>
    <p class="previous-value">
      <span class="previous-label">Prev.</span>
      @if (previous() === null) {
        <span aria-label="Unavailable">—</span>
      } @else {
        {{ previous() | number: '1.0-1' }}{{ suffix() }}
      }
    </p>
    <details class="comparison">
      <summary>
        @if (delta(); as change) {
          <span>{{ change }}</span
          ><small>vs previous</small>
        } @else {
          <small>{{ value() === null ? 'No eligible samples' : 'No comparison baseline' }}</small>
        }
      </summary>
      <p>{{ comparisonTitle() }}</p>
    </details>
  `,
  styleUrl: './metric-card.css',
})
export class MetricCard {
  readonly label = input.required<string>();
  readonly value = input.required<number | null>();
  readonly previous = input.required<number | null>();
  readonly description = input('');
  readonly suffix = input('');
  readonly percentagePoints = input(false);

  protected readonly delta = computed(() => {
    const current = this.value(),
      previous = this.previous();

    if (current === null || previous === null) return null;

    if (!this.percentagePoints() && previous === 0) return current === 0 ? 'No change' : null;

    const change = this.percentagePoints()
      ? current - previous
      : ((current - previous) / previous) * 100;

    if (Math.abs(change) < 0.05) return 'No change';

    return `${change > 0 ? '+' : '-'}${Math.abs(change).toLocaleString('en', { maximumFractionDigits: 1 })}${this.percentagePoints() ? ' pp' : '%'}`;
  });

  protected readonly comparisonTitle = computed(() =>
    this.previous() === null
      ? 'Previous period: no eligible samples'
      : `Previous period: ${this.previous()!.toLocaleString('en', { maximumFractionDigits: 1 })}${this.suffix()}`,
  );
}
