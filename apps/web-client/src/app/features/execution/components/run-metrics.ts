import { Component, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';

@Component({
  selector: 'app-run-metrics',
  imports: [DecimalPipe],
  template: `
    @if (compact()) {
      <dl>
        <div>
          <dt>Duration</dt>
          <dd [attr.aria-label]="elapsedSeconds() === null ? 'Not reported' : null">
            {{ elapsedSeconds() === null ? '—' : duration(elapsedSeconds()!) }}
          </dd>
        </div>
        <div>
          <dt>Failed tools</dt>
          <dd [attr.aria-label]="failedToolCalls() === null ? 'Not reported' : null">
            {{ failedToolCalls() === null ? '—' : (failedToolCalls() | number) }}
          </dd>
        </div>
        <div>
          <dt>Tokens used</dt>
          <dd [attr.aria-label]="totalTokens() === null ? 'Not reported' : null">
            {{ totalTokens() === null ? '—' : (totalTokens() | number)
            }}{{ partial() ? ' (partial)' : '' }}
          </dd>
        </div>
      </dl>
    } @else {
      <div aria-live="polite">
        @if (failedToolCalls() !== null) {
          <span
            >Failed tool calls: <strong>{{ failedToolCalls() | number }}</strong></span
          >
        }
        <span
          >Tokens used:
          <strong>{{ totalTokens() === null ? 'Unavailable' : (totalTokens() | number) }}</strong
          >{{ partial() ? ' (partial)' : '' }}</span
        >
        @if (showTokenBreakdown() && totalTokens() !== null) {
          <span class="muted"
            >Input: {{ inputTokens() | number }} · Output: {{ outputTokens() | number }}</span
          >
        }
        @if (toolCalls() !== null) {
          <span>Tool calls: {{ toolCalls() | number }}</span>
        }
        @if (elapsedSeconds() !== null) {
          <span>{{ elapsedLabel() }}: {{ elapsedSeconds() | number: '1.0-0' }} s</span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    :host > div,
    dl {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px 16px;
    }
    dl {
      gap: 8px 20px;
      margin: 0;
    }
    dt {
      color: var(--color-muted);
    }
    dd {
      margin: 2px 0 0;
      color: var(--color-text);
      font-weight: 600;
      font-size: 0.875rem;
      font-variant-numeric: tabular-nums;
    }
    dd[aria-label] {
      color: var(--color-muted);
    }
    .muted {
      color: var(--color-muted);
    }
  `,
})
export class RunMetrics {
  readonly compact = input(false);
  readonly failedToolCalls = input<number | null>(0);
  readonly totalTokens = input<number | null>(null);
  readonly inputTokens = input(0);
  readonly outputTokens = input(0);
  readonly partial = input(false);
  readonly showTokenBreakdown = input(true);
  readonly toolCalls = input<number | null>(null);
  readonly elapsedLabel = input('Elapsed');
  readonly elapsedSeconds = input<number | null>(null);

  protected duration(elapsed: number) {
    const seconds = Math.round(elapsed);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;

    return [
      ...(hours > 0 ? [`${hours}h`] : []),
      ...(hours > 0 || minutes > 0 ? [`${minutes}m`] : []),
      `${seconds % 60}s`,
    ].join(' ');
  }
}
