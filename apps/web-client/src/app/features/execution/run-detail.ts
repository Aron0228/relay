import { AppButton } from '../../shared/app-button';
import { RunMetrics } from './components/run-metrics';
import { RunKnowledge } from './components/run-knowledge';
import {
  Component,
  DestroyRef,
  inject,
  OnInit,
  signal,
  computed,
  Injector,
  afterNextRender,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe, DecimalPipe, Location, TitleCasePipe, NgTemplateOutlet } from '@angular/common';
import { WorkspaceService } from '../workspace/workspace.service';
import { ExecutionService } from './execution.service';
import { Run, RunEvent, RunResult, isActive } from './execution.models';
import { RunMedia } from './components/run-media';
import { RunStatusBadge } from './components/run-status';
import { ActivityTimeline } from './components/activity-timeline';

@Component({
  selector: 'app-run-detail',
  imports: [
    AppButton,
    RunKnowledge,
    RouterLink,
    DatePipe,
    TitleCasePipe,
    DecimalPipe,
    NgTemplateOutlet,
    RunMetrics,
    RunMedia,
    RunStatusBadge,
    ActivityTimeline,
  ],
  styleUrls: ['./run-detail.css', './run-detail-mobile.css'],
  host: { '(window:resize)': 'resized()' },
  template: `
    @if (error()) {
      <p class="error" role="alert">
        {{ error() }} <button appButton (click)="load()">Retry</button>
      </p>
    }
    @if (run(); as current) {
      <div
        class="inspector"
        [class.phone-inspector]="phone()"
        [class.phone-history]="phoneHistory()"
      >
        @if (phoneSession()) {
          <div class="mobile-status" aria-label="Execution and result">
            <app-run-status [status]="current.status" />
            @if (!active(current) && result()?.result?.verdict; as verdict) {
              <span class="verdict-value" [attr.data-verdict]="verdict"
                >Outcome: {{ verdict.replaceAll('_', ' ') | titlecase }}</span
              >
            }
            @if (active(current)) {
              <button
                appButton
                class="stop"
                type="button"
                (click)="cancel()"
                [disabled]="cancelling() || current.cancelRequested"
              >
                {{ current.cancelRequested || cancelling() ? 'Stopping…' : 'Stop run' }}
              </button>
            }
          </div>
        } @else if (!phone()) {
          <nav class="crumb" aria-label="Breadcrumb">
            <a [routerLink]="liveView ? '/workers' : '/runs'">{{
              liveView ? 'Workers' : 'Runs'
            }}</a>
            <span aria-hidden="true">/</span>
            <span [title]="current.id">#{{ current.id.slice(0, 8) }}</span>
          </nav>
        }
        <header class="goal">
          <h1>{{ goal(current) }}</h1>
          @if (phoneSession()) {
            <p>{{ target(current.targetUrl) || 'Browser test' }}</p>
          } @else {
            <p>
              {{ current.stage?.replaceAll('_', ' ') ?? 'Browser test' | titlecase }}
              @if (current.attempt) {
                <span> · Attempt {{ current.attempt }}</span>
              }
              @if (target(current.targetUrl); as host) {
                <span> · {{ host }}</span>
              }
              <span> · {{ current.createdAt | date: 'mediumDate' }}</span>
            </p>
          }
        </header>

        @if (phoneHistory()) {
          <section class="historical-outcome" aria-label="Execution and result">
            <div class="mobile-status">
              <app-run-status [status]="current.status" />
              @if (result()?.result?.verdict; as verdict) {
                <strong class="verdict-value" [attr.data-verdict]="verdict">
                  {{ resultLabel(current) }}: {{ verdict.replaceAll('_', ' ') | titlecase }}
                </strong>
              }
              @if (active(current)) {
                <button
                  appButton
                  class="stop"
                  type="button"
                  (click)="cancel()"
                  [disabled]="cancelling() || current.cancelRequested"
                >
                  {{ current.cancelRequested || cancelling() ? 'Stopping…' : 'Stop run' }}
                </button>
              }
            </div>
            @if (current.error; as failure) {
              <ng-container
                [ngTemplateOutlet]="narrative"
                [ngTemplateOutletContext]="{
                  heading: 'Execution error',
                  text: failure,
                  failure: true,
                }"
              />
            }
            @if (result()?.result?.summary; as summary) {
              <ng-container
                [ngTemplateOutlet]="narrative"
                [ngTemplateOutletContext]="{
                  heading: 'Result summary',
                  text: summary,
                  failure: false,
                }"
              />
            }
            @if (
              !active(current) &&
              resultLoaded() &&
              !result()?.result?.verdict &&
              !result()?.result?.summary &&
              !current.error
            ) {
              <p class="muted">No test result was reported.</p>
            }
          </section>
        } @else if (!phone()) {
          <section class="outcome" aria-label="Execution and result">
            <div class="outcome-fields">
              <div class="status-field">
                <span class="field-label">Execution status</span>
                <app-run-status [status]="current.status" />
              </div>
              @if (!liveView) {
                <div class="status-field">
                  <span class="field-label">{{ current.taskId ? 'Stage result' : 'Verdict' }}</span>
                  <strong class="verdict-value" [attr.data-verdict]="result()?.result?.verdict">
                    {{
                      result()?.result?.verdict?.replaceAll('_', ' ') ??
                        (active(current) ? 'Pending' : 'Unavailable') | titlecase
                    }}
                  </strong>
                </div>
              }
              @if (active(current)) {
                <button
                  appButton
                  class="stop"
                  (click)="cancel()"
                  [disabled]="cancelling() || current.cancelRequested"
                >
                  {{ current.cancelRequested ? 'Stopping…' : 'Stop run' }}
                </button>
              }
            </div>
            @if (!liveView && !active(current)) {
              <p class="conclusion">
                {{
                  result()?.result?.summary ??
                    current.error ??
                    'No AI verdict was produced for this run.'
                }}
              </p>
              @if (current.error && result()?.result?.summary) {
                <p class="error">{{ current.error }}</p>
              }
              <ng-container [ngTemplateOutlet]="reportedEvidence" />
            }
            @if (liveView && !active(current)) {
              @if (current.error) {
                <p class="error">{{ current.error }}</p>
              }
              <p class="conclusion">
                <a [routerLink]="['/runs', current.id]">View the completed run</a>
              </p>
            }
          </section>
        }

        <div class="execution-metadata">
          <app-run-metrics
            [failedToolCalls]="phone() && !events().length ? null : metrics().failedToolCalls"
            [totalTokens]="metrics().tokens"
            [compact]="phoneHistory()"
            [showTokenBreakdown]="false"
            [partial]="metrics().partial"
            [elapsedSeconds]="elapsed(current)"
            elapsedLabel="Execution time"
          />
          @if (!phone()) {
            <ng-container [ngTemplateOutlet]="technicalDetails" />
          }
        </div>

        <div class="segments" role="group" aria-label="Inspection area">
          @for (section of sections; track section) {
            <button
              appButton
              [attr.aria-pressed]="area() === section"
              [attr.aria-controls]="'inspect-' + section"
              (click)="selectArea(section); section !== 'Replay' && media.pause()"
            >
              {{ section }}
            </button>
          }
        </div>
        <div class="evidence-grid">
          <section
            class="evidence"
            id="inspect-Replay"
            [class.selected]="area() === 'Replay'"
            aria-labelledby="replay-title"
          >
            <header>
              <h2 id="replay-title">
                {{ active(current) ? 'Browser session' : 'Session recording' }}
              </h2>
            </header>
            <app-run-media
              #media
              [run]="current"
              [embedded]="true"
              [compactEmpty]="phoneHistory()"
            />
          </section>
          <section
            class="evidence"
            id="inspect-Activity"
            [class.selected]="area() === 'Activity'"
            aria-labelledby="activity-title"
          >
            <header>
              <h2 id="activity-title">Agent activity</h2>
              <span class="muted">{{
                active(current) ? (connected() ? 'Live' : 'Connecting…') : 'Saved activity'
              }}</span>
            </header>
            <app-activity-timeline [events]="events()" [active]="active(current)" />
          </section>
          <section
            class="evidence context"
            id="inspect-Context"
            [class.selected]="area() === 'Context'"
            aria-labelledby="context-title"
          >
            <header><h2 id="context-title">Execution context</h2></header>
            @if (current.workspaceId && current.environmentId) {
              <app-run-knowledge
                [workspaceId]="current.workspaceId"
                [runId]="current.id"
                [flat]="phone()"
                [visible]="area() === 'Context'"
              />
            } @else {
              <p class="muted context-empty">Workspace context is unavailable for this run.</p>
            }
          </section>
        </div>
        @if (phone()) {
          @if (phoneSession()) {
            @if (!active(current)) {
              <p class="conclusion">
                <a [routerLink]="['/runs', current.id]">View the completed run</a>
              </p>
            }
            @if (current.error) {
              <p class="error">{{ current.error }}</p>
            }
          } @else {
            <ng-container [ngTemplateOutlet]="reportedEvidence" />
          }
          <ng-container [ngTemplateOutlet]="technicalDetails" />
        }
        <ng-template #narrative let-heading="heading" let-text="text" let-failure="failure">
          <div class="narrative" [class.failure]="failure">
            <h2>{{ heading }}</h2>
            <p
              [class.preview]="
                longNarrative(text) && !(failure ? errorExpanded() : summaryExpanded())
              "
              [id]="failure ? 'run-error' : 'run-summary'"
            >
              {{ text }}
            </p>
            @if (longNarrative(text)) {
              <button
                type="button"
                class="narrative-toggle"
                [attr.aria-expanded]="failure ? errorExpanded() : summaryExpanded()"
                [attr.aria-controls]="failure ? 'run-error' : 'run-summary'"
                (click)="toggleNarrative(failure)"
              >
                {{
                  (failure ? errorExpanded() : summaryExpanded())
                    ? 'Show less'
                    : failure
                      ? 'Show full error'
                      : 'Show full summary'
                }}
              </button>
            }
          </div>
        </ng-template>
        <ng-template #reportedEvidence>
          @if (result()?.result; as finding) {
            @if (finding.steps?.length || finding.observations?.length) {
              <details class="metadata">
                <summary>Reported steps and observations</summary>
                @if (finding.steps?.length) {
                  <h3>Steps</h3>
                  <ol>
                    @for (step of finding.steps; track $index) {
                      <li>{{ step }}</li>
                    }
                  </ol>
                }
                @if (finding.observations?.length) {
                  <h3>Observations</h3>
                  <ul>
                    @for (observation of finding.observations; track $index) {
                      <li>{{ observation }}</li>
                    }
                  </ul>
                }
              </details>
            }
          }
        </ng-template>
        <ng-template #technicalDetails>
          <details class="metadata">
            <summary>Execution details</summary>
            @if (phoneHistory()) {
              <h3>Identification</h3>
              <dl>
                <dt>Run ID</dt>
                <dd>
                  <code>{{ current.id }}</code>
                </dd>
              </dl>
              <h3>Configuration</h3>
              <dl>
                <dt>Test goal</dt>
                <dd>{{ goal(current) }}</dd>
                @if (current.targetUrl) {
                  <dt>Target URL</dt>
                  <dd>{{ current.targetUrl }}</dd>
                }
                @if (current.stage) {
                  <dt>Stage</dt>
                  <dd>{{ current.stage.replaceAll('_', ' ') | titlecase }}</dd>
                }
                @if (current.attempt !== undefined) {
                  <dt>Attempt</dt>
                  <dd>{{ current.attempt }}</dd>
                }
                @if (!active(current) && resultLoaded() && !result()?.result?.verdict) {
                  <dt>{{ resultLabel(current) }}</dt>
                  <dd>Not reported</dd>
                }
              </dl>
              <h3>Token usage</h3>
              <dl>
                @if (metrics().tokens !== null) {
                  <dt>Total tokens</dt>
                  <dd>
                    {{ metrics().tokens | number }}{{ metrics().partial ? ' (partial)' : '' }}
                  </dd>
                  <dt>Input tokens</dt>
                  <dd>{{ metrics().input | number }}</dd>
                  <dt>Output tokens</dt>
                  <dd>{{ metrics().output | number }}</dd>
                } @else {
                  <dt>Tokens</dt>
                  <dd>Not reported</dd>
                }
              </dl>
              <h3>Execution timeline</h3>
              <dl><ng-container [ngTemplateOutlet]="timestamps" /></dl>
            } @else {
              <dl>
                @if (metrics().tokens !== null) {
                  <dt>Input tokens</dt>
                  <dd>{{ metrics().input | number }}</dd>
                  <dt>Output tokens</dt>
                  <dd>{{ metrics().output | number }}</dd>
                }
                @if (phoneSession()) {
                  <dt>Test goal</dt>
                  <dd>{{ goal(current) }}</dd>
                  @if (current.stage) {
                    <dt>Stage</dt>
                    <dd>{{ current.stage.replaceAll('_', ' ') | titlecase }}</dd>
                  }
                  @if (current.attempt) {
                    <dt>Attempt</dt>
                    <dd>{{ current.attempt }}</dd>
                  }
                }
                <dt>Run ID</dt>
                <dd>
                  <code>{{ current.id }}</code>
                </dd>
                @if (current.targetUrl) {
                  <dt>Target URL</dt>
                  <dd>{{ current.targetUrl }}</dd>
                }
                <ng-container [ngTemplateOutlet]="timestamps" />
              </dl>
            }
          </details>
        </ng-template>
        <ng-template #timestamps>
          <dt>Created</dt>
          <dd>{{ current.createdAt | date: 'medium' }}</dd>
          @if (current.queuedAt) {
            <dt>Queued</dt>
            <dd>{{ current.queuedAt | date: 'medium' }}</dd>
          }
          @if (current.startedAt) {
            <dt>Started</dt>
            <dd>{{ current.startedAt | date: 'medium' }}</dd>
          }
          @if (current.endedAt) {
            <dt>Ended</dt>
            <dd>{{ current.endedAt | date: 'medium' }}</dd>
          }
        </ng-template>
      </div>
    } @else if (!error()) {
      <p class="muted">{{ liveView ? 'Loading session…' : 'Loading run…' }}</p>
    }
  `,
})
export class RunDetail implements OnInit {
  private readonly workspaces = inject(WorkspaceService);
  private readonly api = inject(ExecutionService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly injector = inject(Injector);

  protected readonly phone = signal(globalThis.innerWidth <= 700);

  private readonly destroy = inject(DestroyRef);

  protected readonly liveView = this.route.snapshot.data['liveView'] === true;
  protected readonly phoneSession = computed(() => this.liveView && this.phone());
  protected readonly phoneHistory = computed(() => !this.liveView && this.phone());

  readonly mobileHeaderTitle = computed(() =>
    this.phone() ? (this.liveView ? 'Worker session' : 'Run details') : null,
  );
  readonly mobileHeaderBackLabel = this.liveView ? 'Back to Workers' : 'Back';
  readonly mobileHeaderBack = () => {
    if (!this.liveView && this.router.lastSuccessfulNavigation()?.previousNavigation) {
      this.location.back();
    } else {
      void this.router.navigate([this.liveView ? '/workers' : '/runs']);
    }
  };

  protected readonly resultLoaded = signal(false);
  protected readonly errorExpanded = signal(false);
  protected readonly summaryExpanded = signal(false);

  protected resultLabel(run: Run) {
    return run.taskId || run.stage ? 'Stage result' : 'Test outcome';
  }

  protected longNarrative(text: string) {
    return text.length > 180 || text.split('\n').length > 3;
  }

  protected toggleNarrative(failure: boolean) {
    (failure ? this.errorExpanded : this.summaryExpanded).update((expanded) => !expanded);
  }

  private readonly offsets = new Map<string, number>();
  private readonly eventIds = new Set<string>();

  private refreshVersion = 0;

  protected readonly run = signal<Run | null>(null);
  protected readonly result = signal<RunResult | null>(null);
  protected readonly events = signal<RunEvent[]>([]);
  protected readonly metrics = computed(() => {
    const events = this.events();
    const latest = [...events]
      .reverse()
      .find(
        (event) =>
          ['agent.metrics', 'agent.completed'].includes(event.type) && event.payload['tokenUsage'],
      )?.payload;

    const usage = latest?.['tokenUsage'] as
      | {
          totalTokens: number;
          inputTokens: number;
          outputTokens: number;
          reportedRequests: number;
          unreportedRequests: number;
        }
      | undefined;

    return {
      failedToolCalls: Number(
        latest?.['failedToolCalls'] ??
          events.filter((event) => event.type === 'agent.tool_failed').length,
      ),
      tokens: usage?.reportedRequests ? usage.totalTokens : null,
      input: usage?.inputTokens ?? 0,
      output: usage?.outputTokens ?? 0,
      partial: !!usage?.reportedRequests && usage.unreportedRequests > 0,
    };
  });

  protected readonly error = signal('');
  protected readonly connected = signal(false);
  protected readonly cancelling = signal(false);
  protected readonly active = isActive;
  protected readonly sections = ['Replay', 'Activity', 'Context'] as const;
  protected readonly area = signal<(typeof this.sections)[number]>('Replay');

  protected resized() {
    this.phone.set(globalThis.innerWidth <= 700);
  }

  protected selectArea(area: (typeof this.sections)[number]) {
    if (area === this.area()) return;

    if (this.phone()) this.offsets.set(this.area(), globalThis.scrollY);

    this.area.set(area);

    if (this.phone()) {
      afterNextRender(
        () => {
          if (area === this.area()) globalThis.scrollTo(0, this.offsets.get(area) ?? 0);
        },
        { injector: this.injector },
      );
    }
  }

  protected goal(run: Run) {
    const prefix = run.stage?.replaceAll('_', ' ') + ': ';

    return run.stage && run.title.startsWith(prefix) ? run.title.slice(prefix.length) : run.title;
  }

  protected target(url?: string) {
    if (!url) return '';

    try {
      const {host, pathname} = new URL(url);
      return host ? host + (pathname === '/' ? '' : pathname) : url;
    } catch {
      return url;
    }
  }

  protected elapsed(run: Run) {
    if (!run.startedAt || !run.endedAt) return null;

    const milliseconds = Date.parse(run.endedAt) - Date.parse(run.startedAt);

    return milliseconds >= 0 ? milliseconds / 1000 : null;
  }

  private stop?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private id = this.route.snapshot.paramMap.get('id')!;

  constructor() {
    this.destroy.onDestroy(() => {
      this.closed = true;

      this.stop?.();

      clearTimeout(this.timer);
    });
  }

  ngOnInit() {
    void this.load();
  }

  protected async load() {
    this.stop?.();

    clearTimeout(this.timer);

    this.error.set('');

    try {
      const run = await this.api.get(this.id);

      if (this.closed) return;

      if (run.workspaceId && run.workspaceId !== this.workspaces.active()?.id) {
        const workspace = this.workspaces.items().find((item) => item.id === run.workspaceId);

        if (workspace) {
          this.workspaces.activate(workspace.id);
        }
      }

      this.run.set(run);

      this.stop = this.api.watch(
        this.id,
        Number(this.events().at(-1)?.sequence ?? 0),
        (event) => {
          if (this.eventIds.has(event.id)) return;

          this.eventIds.add(event.id);
          this.events.update((events) => [...events, event]);

          if (['run.completed', 'run.failed', 'run.cancelled'].includes(event.type))
            void this.refresh();
        },
        (connected) => this.connected.set(connected),
      );

      await this.refresh();
    } catch {
      this.error.set(
        'Could not load this run. It may be unavailable or belong to another account.',
      );
    }
  }

  private async refresh() {
    clearTimeout(this.timer);

    const version = ++this.refreshVersion;

    try {
      const run = await this.api.get(this.id);

      if (this.closed || version !== this.refreshVersion) return;

      this.run.set(run);

      this.error.set('');
      if (!isActive(run)) {
        const result = await this.api.result(this.id);

        if (!this.closed && version === this.refreshVersion) {
          this.result.set(result);
          this.resultLoaded.set(true);
        }
      }
    } catch {
      if (!this.closed && version === this.refreshVersion)
        this.error.set('Could not refresh the run.');
    } finally {
      if (!this.closed && version === this.refreshVersion && this.run() && isActive(this.run()!))
        this.timer = setTimeout(() => {
          void this.refresh();
        }, 2500);
    }
  }

  protected async cancel() {
    const run = this.run();

    if (!run || !isActive(run) || run.cancelRequested || this.cancelling()) return;
    this.cancelling.set(true);

    try {
      await this.api.cancel(this.id);

      await this.refresh();
    } catch {
      this.error.set('Could not stop this run. Please try again.');
    } finally {
      this.cancelling.set(false);
    }
  }
}
