import { Component, input, output, signal } from '@angular/core';
import {
  LucideDynamicIcon,
  LucideCopy,
  LucideRotateCcw,
  LucideChevronDown,
  LucideCheck,
  LucideCircleAlert,
} from '@lucide/angular';
import { MarkdownContent } from '../../shared/markdown-content';
import { IconButton } from '../../shared/icon-button';
import { AssistantMessage } from './assistant.models';
import { AssistantSourceCard } from './assistant-source';

export const assistantToolLabel = (name: string) =>
  ({
    listEnvironments: 'Finding environments',
    searchRuns: 'Finding relevant runs',
    getRun: 'Reading run details',
    getRunEvents: 'Reviewing saved observations',
    getRunMetrics: 'Comparing run metrics',
    searchEnvironmentKnowledge: 'Checking environment knowledge',
    getSystemGuide: 'Checking how the system works',
    finish: 'Preparing the answer',
  })[name] ?? 'Checking sources';
@Component({
  selector: 'app-assistant-message',
  imports: [MarkdownContent, AssistantSourceCard, IconButton, LucideDynamicIcon],
  template: ` <article
    [class.user]="message().role === 'user'"
    [attr.aria-label]="message().role === 'user' ? 'Your message' : 'Assistant response'"
  >
    @if (message().role === 'user') {
      <p class="user-text">{{ message().content }}</p>
    } @else {
      @if (message().status === 'failed') {
        <div class="response-error" role="alert">
          <svg [lucideIcon]="icons.alert" [size]="18" aria-hidden="true"></svg>
          <div>
            <strong>The answer couldn’t be completed</strong>
            <p>{{ message().content }}</p>
          </div>
        </div>
      } @else {
        @if (message().content) {
          <app-markdown-content
            [content]="message().content"
            [baseUrl]="baseUrl"
            [allowImages]="false"
          />
        } @else if (message().status === 'pending') {
          <div class="loading" role="status">
            <span class="status-dot"></span>{{ activityLabel() }}
          </div>
          <div class="skeleton" aria-hidden="true"><i></i><i></i><i></i></div>
        }
        @if (message().status === 'pending' && message().content) {
          <p class="draft-state" role="status">
            Writing · sources are checked before the answer is final
          </p>
        }
        @if (message().status === 'cancelled') {
          <p class="stopped">
            Response stopped{{ message().content ? ' · this draft is incomplete' : '' }}
          </p>
        }
      }
      @if (message().uncertainties?.length) {
        <details class="uncertainty">
          <summary>
            {{
              message().certainty === 'tentative'
                ? 'A possible explanation, not a confirmed cause'
                : 'What remains uncertain'
            }}<svg [lucideIcon]="icons.chevron" [size]="13" aria-hidden="true"></svg>
          </summary>
          <ul>
            @for (item of message().uncertainties; track $index) {
              <li>{{ item }}</li>
            }
          </ul>
        </details>
      }
      @if (message().sources?.length) {
        <details class="references">
          <summary>
            {{ message().sources.length }} {{ message().sources.length === 1 ? 'source' : 'sources'
            }}<svg [lucideIcon]="icons.chevron" [size]="13" aria-hidden="true"></svg>
          </summary>
          <div class="source-list">
            @for (source of message().sources; track source.id) {
              <app-assistant-source [source]="source" />
            }
          </div>
        </details>
      }
      @if (message().toolCalls?.length) {
        <details class="activity">
          <summary>
            {{ message().status === 'pending' ? activityLabel() : 'View activity'
            }}<svg [lucideIcon]="icons.chevron" [size]="13" aria-hidden="true"></svg>
          </summary>
          <ol>
            @for (tool of message().toolCalls; track $index) {
              <li>
                <span class="activity-dot" [class.failed]="tool.status === 'failed'"></span
                ><span>{{ toolLabel(tool.name) }}</span
                ><span class="activity-state">{{
                  tool.status === 'completed'
                    ? 'Done'
                    : tool.status === 'failed'
                      ? 'Unsuccessful'
                      : 'In progress'
                }}</span>
              </li>
            }
          </ol>
        </details>
      }
      @if (message().status !== 'pending') {
        <div class="actions">
          <button
            appIconButton
            type="button"
            [attr.aria-label]="copied() ? 'Response copied' : 'Copy response'"
            [title]="copied() ? 'Copied' : 'Copy response'"
            (click)="copy()"
          >
            <svg
              [lucideIcon]="copied() ? icons.check : icons.copy"
              [size]="15"
              aria-hidden="true"
            ></svg>
          </button>
          @if (canRetry() && (message().status === 'failed' || message().status === 'cancelled')) {
            <button class="retry" type="button" (click)="retried.emit()">
              <svg [lucideIcon]="icons.retry" [size]="14" aria-hidden="true"></svg>Try again
            </button>
          }
          <span class="copy-status" role="status">{{ copyError() }}</span>
        </div>
      }
    }
  </article>`,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    article {
      font-size: 14px;
      line-height: 1.75;
      min-width: 0;
    }
    article.user {
      display: flex;
      justify-content: flex-end;
    }
    .user-text {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      background: var(--color-surface);
      border-radius: 16px;
      padding: 12px 18px;
      max-width: 85%;
      margin: 0;
    }
    .loading {
      display: flex;
      gap: 9px;
      align-items: center;
      color: var(--color-muted);
      font-size: 13px;
    }
    .status-dot {
      width: 7px;
      height: 7px;
      background: var(--color-primary);
      border-radius: 50%;
      animation: breathe 1.4s ease-in-out infinite;
    }
    .skeleton {
      display: grid;
      gap: 12px;
      padding: 18px 0;
    }
    .skeleton i {
      height: 8px;
      border-radius: 3px;
      background: var(--color-surface);
      width: 90%;
      animation: breathe 1.4s ease-in-out infinite;
    }
    .skeleton i:nth-child(2) {
      width: 97%;
    }
    .skeleton i:nth-child(3) {
      width: 63%;
    }
    summary {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      list-style: none;
      cursor: pointer;
      font-size: 12px;
      color: var(--color-muted);
      padding: 3px 0;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    summary:hover {
      color: var(--color-text);
    }
    details[open] > summary svg {
      transform: rotate(180deg);
    }
    summary:focus-visible,
    button:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: 3px;
    }
    .references,
    .uncertainty,
    .activity {
      margin-top: 14px;
    }
    .references summary {
      color: var(--color-text);
      font-weight: 500;
    }
    .source-list {
      display: grid;
      gap: 5px;
      margin-top: 8px;
    }
    .uncertainty ul {
      padding-left: 18px;
      color: var(--color-muted);
      font-size: 13px;
      margin: 8px 0 0;
    }
    .activity ol {
      list-style: none;
      padding: 8px 0;
      margin: 0;
      font-size: 12px;
      color: var(--color-muted);
    }
    .activity li {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 5px 0;
    }
    .activity-dot {
      width: 5px;
      height: 5px;
      flex-shrink: 0;
      border-radius: 50%;
      background: var(--color-muted);
    }
    .activity-dot.failed {
      background: var(--color-error);
    }
    .activity-state {
      margin-left: auto;
      font-size: 10px;
    }
    .actions {
      display: flex;
      gap: 4px;
      align-items: center;
      margin-top: 10px;
    }
    .retry {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font: inherit;
      font-size: 12px;
      background: transparent;
      border: 0;
      color: var(--color-muted);
      padding: 6px 9px;
      border-radius: 6px;
      cursor: pointer;
    }
    .retry:hover {
      background: var(--color-surface);
      color: var(--color-text);
    }
    .draft-state,
    .stopped {
      font-size: 11px;
      color: var(--color-muted);
      margin: 12px 0 0;
    }
    .response-error {
      display: flex;
      gap: 12px;
      align-items: start;
      color: var(--color-error);
    }
    .response-error svg {
      flex-shrink: 0;
      margin-top: 4px;
    }
    .response-error strong {
      font-size: 14px;
      font-weight: 500;
    }
    .response-error p {
      font-size: 13px;
      color: var(--color-muted);
      margin: 6px 0 0;
      overflow-wrap: anywhere;
    }
    .copy-status {
      font-size: 11px;
      color: var(--color-muted);
    }
    @keyframes breathe {
      50% {
        opacity: 0.4;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .status-dot,
      .skeleton i {
        animation: none;
      }
    }
  `,
})
export class AssistantMessageCard {
  readonly message = input.required<AssistantMessage>();
  readonly canRetry = input(false);
  readonly retried = output<void>();

  protected readonly baseUrl = globalThis.location?.origin ?? 'https://example.invalid';
  protected readonly copied = signal(false);
  protected readonly copyError = signal('');
  protected readonly icons = {
    copy: LucideCopy,
    retry: LucideRotateCcw,
    chevron: LucideChevronDown,
    check: LucideCheck,
    alert: LucideCircleAlert,
  };
  protected readonly toolLabel = assistantToolLabel;

  protected activityLabel() {
    return assistantToolLabel(this.message().toolCalls?.at(-1)?.name ?? '');
  }

  protected async copy() {
    try {
      await navigator.clipboard.writeText(this.message().content);
      this.copied.set(true);
      this.copyError.set('');
    } catch {
      this.copyError.set('Clipboard access is unavailable.');
    }
  }
}
