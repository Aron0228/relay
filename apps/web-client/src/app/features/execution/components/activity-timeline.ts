import { Component, computed, effect, ElementRef, input, signal, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import {
  LucideDynamicIcon,
  LucideArrowUpRight,
  LucideCamera,
  LucideChevronDown,
  LucideCode,
  LucideBookOpen,
  LucideFileText,
  LucideKeyboard,
  LucideListTree,
  LucideMousePointer,
  LucideSparkles,
} from '@lucide/angular';
import { RunEvent } from '../execution.models';

const toolTypes = new Set(['agent.tool_called', 'agent.tool_completed', 'agent.tool_failed']);
const actions = new Map([
  ['browserNavigate', { label: 'Navigate to a page', icon: LucideArrowUpRight }],
  ['browserClick', { label: 'Click element', icon: LucideMousePointer }],
  ['browserFill', { label: 'Fill input', icon: LucideKeyboard }],
  ['browserPress', { label: 'Press key', icon: LucideKeyboard }],
  ['browserText', { label: 'Read element text', icon: LucideFileText }],
  ['browserSnapshot', { label: 'Inspect accessibility tree', icon: LucideListTree }],
  ['browserScreenshot', { label: 'Capture screenshot', icon: LucideCamera }],
  ['searchEnvironmentKnowledge', { label: 'Search environment knowledge', icon: LucideBookOpen }],
  ['searchKnowledgePatches', { label: 'Search candidate patches', icon: LucideBookOpen }],
  ['verifyKnowledgePatch', { label: 'Check candidate patch', icon: LucideBookOpen }],
  ['proposeEnvironmentKnowledge', { label: 'Propose knowledge', icon: LucideBookOpen }],
  ['patchEnvironmentKnowledge', { label: 'Propose a knowledge change', icon: LucideBookOpen }],
  ['finish', { label: 'Submit result', icon: LucideFileText }],
  ['reportProgress', { label: 'Report progress', icon: LucideSparkles }],
]);

function groupEvents(events: RunEvent[]) {
  const groups = new Map<string, RunEvent[]>();
  const ordered = [...events].sort((a, b) => a.sequence - b.sequence);

  for (const event of ordered) {
    const id = event.payload['callId'];

    if (!toolTypes.has(event.type) || typeof id !== 'string' || !id.trim()) continue;

    const group = groups.get(id) ?? [];

    group.push(event);
    groups.set(id, group);
  }

  const matched = new Map<string, RunEvent[]>();
  const consumed = new Set<string>();

  for (const group of groups.values()) {
    if (group.length !== 2) continue;

    const start = group.find((event) => event.type === 'agent.tool_called');
    const end = group.find((event) => event.type !== 'agent.tool_called');

    if (
      !start ||
      !end ||
      typeof start.payload['name'] !== 'string' ||
      start.payload['name'] !== end.payload['name']
    )
      continue;

    matched.set(start.id, [start, end]);
    consumed.add(end.id);
  }

  return ordered
    .filter((event) => !consumed.has(event.id))
    .map((event) => matched.get(event.id) ?? [event]);
}

function parsePayload(value: unknown): unknown {
  if (typeof value !== 'string') return value;

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function payloadText(value: unknown) {
  const parsed = parsePayload(value);

  return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2);
}

function argumentsOf(event: RunEvent) {
  const args = parsePayload(event.payload['arguments']);

  return args && typeof args === 'object' && !Array.isArray(args) ? Object.entries(args) : [];
}

function contextOf(name: string, fields: [string, unknown][]) {
  const args = new Map(fields);

  if (name === 'browserPress' && typeof args.get('key') === 'string')
    return String(args.get('key'));

  if (!['browserClick', 'browserFill', 'browserText', 'browserPress'].includes(name)) return '';

  const target = args.get('selector') || args.get('name') || args.get('role');

  return typeof target === 'string' ? target : '';
}

@Component({
  selector: 'app-activity-timeline',
  imports: [DatePipe, LucideDynamicIcon],
  template: `
    @if (failedCount()) {
      <div class="filters" role="group" aria-label="Filter activity">
        <button type="button" [attr.aria-pressed]="!failedOnly()" (click)="failedOnly.set(false)">
          All activity
        </button>
        <button type="button" [attr.aria-pressed]="failedOnly()" (click)="failedOnly.set(true)">
          Failed tools ({{ failedCount() }})
        </button>
      </div>
    }
    <div
      #viewport
      class="timeline"
      (scroll)="scroll($event)"
      [attr.role]="active() ? 'log' : null"
      aria-label="Agent activity"
    >
      @for (item of visible(); track item.id) {
        <article>
          @if (item.tool) {
            <details>
              <summary class="row">
                <svg [lucideIcon]="item.icon" [size]="16" aria-hidden="true"></svg>
                <span class="action"
                  ><strong>{{ item.title }}</strong>
                  @if (item.text) {
                    <span class="target">{{ item.text }}</span>
                  }
                </span>
                <span class="meta" [class.failed]="item.state === 'Failed'">
                  {{ item.state }}
                  @if (item.duration !== null) {
                    <small>{{ item.duration }}</small>
                  } @else if (item.date) {
                    <time>{{ item.date | date: 'HH:mm:ss' }}</time>
                  }
                </span>
                <svg class="chevron" [lucideIcon]="chevron" [size]="14" aria-hidden="true"></svg>
              </summary>
              <div class="technical">
                <p>
                  <code>{{ item.tool }}</code>
                </p>
                @if (item.fields.length) {
                  <h4>Input</h4>
                  <dl>
                    @for (field of item.fields; track field[0]) {
                      <dt>{{ field[0] }}</dt>
                      <dd>
                        <code>{{ format(field[1]) }}</code>
                      </dd>
                    }
                  </dl>
                } @else if (item.events[0].payload['arguments'] !== undefined) {
                  <h4>Input</h4>
                  <pre>{{ format(item.events[0].payload['arguments']) }}</pre>
                }
                @if (item.output !== undefined) {
                  <h4>{{ item.state === 'Failed' ? 'Error output' : 'Output' }}</h4>
                  <pre>{{ format(item.output) }}</pre>
                }
                <details class="raw">
                  <summary>Lifecycle events</summary>
                  @for (event of item.events; track event.id) {
                    <pre>{{ raw(event) }}</pre>
                  }
                </details>
              </div>
            </details>
          } @else {
            <div class="row">
              <svg [lucideIcon]="item.icon" [size]="16" aria-hidden="true"></svg>
              <span class="action"
                ><strong>{{ item.title }}</strong></span
              >
              <time>{{ item.date | date: 'HH:mm:ss' }}</time>
            </div>
            @if (item.text) {
              @if (item.longMessage) {
                <button
                  class="message-toggle"
                  type="button"
                  [attr.aria-controls]="'relay-message-' + item.id"
                  [attr.aria-expanded]="expandedMessages().has(item.id)"
                  (click)="toggleMessage(item.id)"
                >
                  {{ expandedMessages().has(item.id) ? 'Collapse message' : 'Show full message' }}
                </button>
              }
              <p
                class="message"
                [id]="item.longMessage ? 'relay-message-' + item.id : null"
                [class.preview]="item.longMessage && !expandedMessages().has(item.id)"
              >
                {{ item.text }}
              </p>
            }
          }
        </article>
      } @empty {
        <p class="empty">
          {{ active() ? 'Waiting for agent activity…' : 'No agent activity reported.' }}
        </p>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 12px;
      border-bottom: 1px solid var(--color-border);
    }
    button {
      font: inherit;
      font-size: 12px;
      min-height: 36px;
      cursor: pointer;
      color: var(--color-muted);
      background: transparent;
      border: 0;
      border-radius: 6px;
      padding: 0 9px;
    }
    button[aria-pressed='true'] {
      background: var(--color-selected);
      color: var(--color-text);
    }
    .timeline {
      max-height: 560px;
      overflow: auto;
    }
    article + article {
      border-top: 1px solid var(--color-border);
    }
    .row {
      display: flex;
      gap: 10px;
      align-items: center;
      padding: 10px 14px;
      min-height: 48px;
      color: var(--color-muted);
    }
    .row svg {
      flex: none;
    }
    .action {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    strong {
      color: var(--color-text);
      font-size: 13px;
      font-weight: 600;
    }
    .target {
      display: block;
      font-size: 11px;
      margin-top: 3px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    summary {
      cursor: pointer;
      list-style: none;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    summary:hover {
      background: var(--color-surface);
    }
    summary:focus-visible,
    button:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: -2px;
    }
    details[open] > summary .chevron {
      transform: rotate(180deg);
    }
    .meta {
      text-align: right;
      font-size: 11px;
    }
    time,
    small {
      font-size: 10px;
      font-variant-numeric: tabular-nums;
      color: var(--color-muted);
    }
    .meta time,
    .meta small {
      display: block;
      margin-top: 3px;
    }
    .failed {
      color: var(--color-error);
    }
    .message {
      margin: -2px 14px 14px 40px;
      font-size: 13px;
      line-height: 1.6;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .message.preview {
      display: -webkit-box;
      -webkit-line-clamp: 4;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
    .message-toggle {
      color: var(--color-primary);
      margin: -4px 0 2px 40px;
      padding: 0;
      min-height: 44px;
    }
    .technical {
      margin: 0 12px 12px;
      padding: 12px;
      border-radius: 8px;
      background: var(--color-surface);
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .technical p,
    dl,
    pre {
      margin: 0;
    }
    h4 {
      margin: 12px 0 6px;
      font-size: 12px;
      color: var(--color-muted);
    }
    dl {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
      gap: 6px;
    }
    dt {
      color: var(--color-muted);
    }
    dd {
      margin: 0;
      white-space: pre-wrap;
    }
    pre {
      padding: 8px;
      max-height: 240px;
      overflow: auto;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      background: var(--color-background);
      border-radius: 5px;
    }
    .raw {
      margin-top: 12px;
    }
    .raw summary {
      list-style: revert;
      color: var(--color-muted);
      padding: 8px 0;
    }
    .raw pre + pre {
      margin-top: 6px;
    }
    .empty {
      color: var(--color-muted);
      padding: 4px 14px;
      font-size: 13px;
    }
    @container inspector (max-width: 850px) {
      .timeline {
        max-height: none;
        overflow: visible;
      }
    }
  `,
})
export class ActivityTimeline {
  readonly events = input.required<RunEvent[]>();
  readonly active = input(false);

  protected readonly chevron = LucideChevronDown;
  protected readonly format = payloadText;
  protected readonly raw = (event: RunEvent) => JSON.stringify(event, null, 2);
  protected readonly failedOnly = signal(false);
  protected readonly expandedMessages = signal<ReadonlySet<string>>(new Set());

  private readonly viewport = viewChild<ElementRef<HTMLElement>>('viewport');

  private follow = true;

  protected toggleMessage(id: string) {
    this.expandedMessages.update((current) => {
      const next = new Set(current);

      if (!next.delete(id)) next.add(id);

      return next;
    });
  }

  constructor() {
    effect(() => {
      this.events();

      if (!this.active()) return;

      queueMicrotask(() => {
        const element = this.viewport()?.nativeElement;

        if (this.follow && element && element.clientHeight)
          element.scrollTop = element.scrollHeight;
      });
    });
  }

  protected scroll(event: Event) {
    const element = event.target as HTMLElement;

    this.follow = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
  }

  protected readonly items = computed(() =>
    groupEvents(this.events()).flatMap((events) => {
      const [event] = events;
      const last = events.at(-1)!;
      const payload = event.payload;
      const tool = toolTypes.has(event.type) ? String(payload['name'] || 'Unknown tool') : '';
      const action = actions.get(tool);
      const fields = argumentsOf(event);
      const elapsed = Date.parse(last.createdAt) - Date.parse(event.createdAt);

      const duration =
        events.length > 1 && elapsed >= 0
          ? elapsed < 1000
            ? `${elapsed} ms`
            : `${(elapsed / 1000).toFixed(1)} s`
          : null;

      const state =
        last.type === 'agent.tool_failed'
          ? 'Failed'
          : last.type === 'agent.tool_completed'
            ? 'Completed'
            : this.active()
              ? 'In progress'
              : 'Incomplete';

      const patch = event.type === 'agent.knowledge_verification';
      const inspection =
        event.type === 'planner.surface'
          ? 'Page inspected'
          : event.type === 'planner.surface_unavailable'
            ? 'Page inspection failed'
            : '';
      const message = event.type === 'agent.summary' || payload['kind'] === 'message';
      const text = tool
        ? contextOf(tool, fields)
        : String((inspection ? payload['path'] : payload[patch ? 'reason' : 'text']) ?? '');

      if (!tool && !patch && !inspection && !['agent.activity', 'agent.summary'].includes(event.type))
        return [];

      return [
        {
          id: event.id,
          date: event.createdAt,
          tool,
          events,
          fields,
          duration,
          state,
          output: last.payload['output'] ?? last.payload['error'],
          icon: tool ? (action?.icon ?? LucideCode) : inspection ? LucideListTree : LucideSparkles,
          title: tool
            ? (action?.label ?? tool)
            : patch
              ? `Knowledge patch · ${payload['result']}`
              : inspection || (message ? 'Relay' : 'Observation'),
          text,
          longMessage:
            message && !patch && !tool && (text.length > 300 || text.split('\n').length > 5),
        },
      ];
    }),
  );
  protected readonly failedCount = computed(
    () => this.items().filter((item) => item.tool && item.state === 'Failed').length,
  );
  protected readonly visible = computed(() =>
    this.failedOnly() && this.failedCount()
      ? this.items().filter((item) => item.tool && item.state === 'Failed')
      : this.items(),
  );
}
