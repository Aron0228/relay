import { Component, computed, input } from '@angular/core';

@Component({
  selector: 'app-issue-status',
  template: `<span
    class="badge"
    [class.confirmed]="outcome() === 'reproduced' || outcome() === 'fixed'"
    [class.working]="!finished()"
    [class.mobile-compact]="mobileCompact()"
    [attr.data-tone]="tone()"
    ><span class="dot" aria-hidden="true"></span>
    @if (failed()) {
      <span class="desktop-label">{{ label() }}</span>
      <span class="mobile-label">Investigation failed</span>
    } @else {
      {{ label() }}
    }
  </span>`,
  styles: `
    .badge {
      display: inline-flex;
      padding: 5px 9px;
      border: 1px solid var(--color-border);
      border-radius: 6px;
      font-size: 11px;
      white-space: nowrap;
      color: var(--color-muted);
    }
    .confirmed {
      color: var(--color-text);
      background: var(--color-selected);
    }
    .working {
      color: var(--color-text);
    }
    .dot,
    .mobile-label {
      display: none;
    }
    @media (max-width: 700px) {
      .mobile-compact {
        align-items: baseline;
        gap: 6px;
        padding: 0;
        border: 0;
        background: transparent;
        white-space: normal;
        font-size: 0.8125rem;
        color: var(--color-muted);
      }
      .mobile-compact .dot {
        display: block;
        flex: 0 0 6px;
        height: 6px;
        border-radius: 50%;
        background: currentColor;
        align-self: center;
      }
      .mobile-compact[data-tone='accent'] {
        color: var(--color-primary-hover);
      }
      .mobile-compact[data-tone='warning'] {
        color: var(--color-warning);
      }
      .mobile-compact[data-tone='success'] {
        color: var(--color-success);
      }
      .mobile-compact[data-tone='error'] {
        color: var(--color-error);
      }
      .mobile-compact .desktop-label {
        display: none;
      }
      .mobile-compact .mobile-label {
        display: inline;
      }
    }
  `,
})
export class IssueStatus {
  readonly status = input.required<string>();
  readonly outcome = input<string | null>(null);
  readonly mobileCompact = input(false);

  protected readonly finished = computed(() =>
    ['completed', 'failed', 'cancelled'].includes(this.status()),
  );
  protected readonly label = computed(() => {
    if (!this.finished()) return this.status() === 'running' ? 'In progress' : 'Queued';
    if (this.status() === 'cancelled') return 'Cancelled';
    if (this.outcome() === 'fixed') return 'Fixed';
    if (this.outcome() === 'not_fixed') return 'Not fixed';
    if (this.outcome() === 'reproduced') return 'Reproduced';
    if (this.outcome() === 'not_reproduced') return 'Not reproduced';

    return 'Uncertain';
  });
  protected readonly failed = computed(
    () => this.status() === 'failed' && this.label() === 'Uncertain',
  );
  protected readonly tone = computed(() => {
    if (this.failed()) return 'error';

    switch (this.label()) {
      case 'In progress':
        return 'accent';
      case 'Reproduced':
      case 'Not fixed':
        return 'warning';
      case 'Not reproduced':
      case 'Fixed':
        return 'success';
      default:
        return 'muted';
    }
  });
}

export function issueOutcomeLabel(outcome: string | null | undefined): string {
  if (outcome === 'fixed') return 'Fixed';
  if (outcome === 'not_fixed') return 'Not fixed';
  if (outcome === 'reproduced') return 'Reproduced';
  if (outcome === 'not_reproduced') return 'Not reproduced';
  if (outcome === 'inconclusive') return 'Uncertain';

  return outcome ?? 'Waiting for a result';
}
