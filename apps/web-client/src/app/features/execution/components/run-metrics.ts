import { Component, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';

@Component({
  selector: 'app-run-metrics',
  imports: [DecimalPipe],
  template: `
    <div aria-live="polite">
      <span
        >Failed tool calls: <strong>{{ failedToolCalls() | number }}</strong></span
      >
      <span
        >Tokens used:
        <strong>{{ totalTokens() === null ? 'Unavailable' : (totalTokens() | number) }}</strong
        >{{ partial() ? ' (partial)' : '' }}</span
      >
      @if (totalTokens() !== null) {
        <span class="muted"
          >Input: {{ inputTokens() | number }} · Output: {{ outputTokens() | number }}</span
        >
      }
      @if (toolCalls() !== null) {
        <span>Tool calls: {{ toolCalls() | number }}</span>
      }
      @if (elapsedSeconds() !== null) {
        <span>Elapsed: {{ elapsedSeconds() | number: '1.0-0' }} s</span>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    div {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 12px 24px;
    }
    .muted {
      color: var(--color-muted);
    }
  `,
})
export class RunMetrics {
  readonly failedToolCalls = input(0);
  readonly totalTokens = input<number | null>(null);
  readonly inputTokens = input(0);
  readonly outputTokens = input(0);
  readonly partial = input(false);
  readonly toolCalls = input<number | null>(null);
  readonly elapsedSeconds = input<number | null>(null);
}
