import { Component, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { ContentStack, SectionHeading, ActionRow } from '../../shared/layout';
import { AppButton } from '../../shared/app-button';
import { WorkspaceService, Environment } from '../workspace/workspace.service';
import { WorkspaceSidePanel } from '../workspace/components/workspace-side-panel';
import { RunMetrics } from '../execution/components/run-metrics';
import { RunStatusBadge } from '../execution/components/run-status';
import { GeneralTestingApi } from './general-testing.service';
import { GeneralTask, GeneralTestDetail, TestSchedule } from './general-testing.models';
import { ScheduleForm } from './schedule-form';
import { IssueCandidateCard } from './issue-candidate-card';

@Component({
  selector: 'app-general-testing',
  imports: [
    DatePipe,
    RunMetrics,
    RouterLink,
    ContentStack,
    SectionHeading,
    ActionRow,
    AppButton,
    WorkspaceSidePanel,
    RunStatusBadge,
    ScheduleForm,
    IssueCandidateCard,
  ],
  template: `
    <app-content-stack [gap]="mobile() ? 22 : 32" [class.mobile-testing]="mobile()">
      @if (error()) {
        <p class="error" role="alert">{{ error() }}</p>
      }
      @if (mobile() && busy()) {
        <p role="status">Loading testing settings…</p>
      }
      <app-content-stack [gap]="mobile() ? 8 : 24">
        <app-section-heading
          title="Test schedules"
          [description]="
            mobile() ? '' : 'Run general browser checks on an environment at a recurring time.'
          "
        >
          @if (workspaces.admin()) {
            <button appButton [class.mobile-primary]="mobile()" (click)="edit(null)">
              New schedule
            </button>
          }
        </app-section-heading>
        @for (schedule of schedules(); track schedule.id) {
          <div class="row">
            <div>
              <strong>{{ schedule.name }}</strong>
              @if (mobile()) {
                <p class="schedule-status">
                  <span class="test-badge" [class.enabled]="schedule.enabled">
                    {{ schedule.enabled ? 'Enabled' : 'Paused' }}
                  </span>
                  <span>{{ environmentName(schedule.environmentId) }}</span>
                </p>
                @if (schedule.nextRunAt) {
                  <dl class="schedule-next-run">
                    <dt>Next run (local time)</dt>
                    <dd>{{ schedule.nextRunAt | date: 'medium' }}</dd>
                  </dl>
                }
                <dl class="schedule-config">
                  <div>
                    <dt>Timezone</dt>
                    <dd>{{ schedule.timezone }}</dd>
                  </div>
                  <div>
                    <dt>Cron</dt>
                    <dd>
                      <code>{{ schedule.cron }}</code>
                    </dd>
                  </div>
                </dl>
              } @else {
                <p>
                  {{ environmentName(schedule.environmentId) }} ·
                  {{ schedule.enabled ? 'Enabled' : 'Paused' }}
                </p>
                <p>
                  {{ schedule.cron }} · {{ schedule.timezone }}
                  @if (schedule.nextRunAt) {
                    · Next: {{ schedule.nextRunAt | date: 'medium' }}
                  }
                </p>
              }
              @if (schedule.lastError) {
                <p class="error">{{ schedule.lastError }}</p>
              }
            </div>
            @if (workspaces.admin()) {
              <app-action-row
                ><button appButton (click)="edit(schedule)">Edit</button
                ><button appButton [disabled]="busy()" (click)="remove(schedule.id)">
                  Delete
                </button></app-action-row
              >
            }
          </div>
        } @empty {
          <p class="muted">No test schedules configured.</p>
        }
      </app-content-stack>
      <app-content-stack [gap]="mobile() ? 8 : 24">
        <app-section-heading
          title="General tests"
          [description]="
            mobile() ? '' : 'Review the exercised areas, independent checks and discovered issues.'
          "
          ><button appButton [disabled]="busy()" (click)="load()">
            Refresh
          </button></app-section-heading
        >
        @for (task of tasks(); track task.id) {
          <button class="row test" (click)="open(task.id)">
            <span
              ><strong>{{ task.issueTitle }}</strong
              ><span
                >{{ task.createdAt | date: 'medium' }}
                @if (task.generalState?.phase) {
                  · {{ task.generalState?.phase }}
                }
              </span></span
            >
            @if (mobile()) {
              <span class="test-meta">
                <span class="test-badge" [class.failed]="task.status === 'failed'"
                  >Execution: {{ task.status }}</span
                >
                @if (task.outcome) {
                  <span class="test-badge" [class.failed]="task.outcome === 'failed'"
                    >Outcome: {{ task.outcome }}</span
                  >
                }
              </span>
            } @else {
              <span>{{ task.outcome || task.status }}</span>
            }
          </button>
        } @empty {
          <p class="muted">
            No general tests yet. A scheduled occurrence starts them automatically.
          </p>
        }
      </app-content-stack>
      @if (detail(); as current) {
        <app-content-stack>
          <app-section-heading
            [title]="current.task.issueTitle"
            [description]="
              current.task.result?.summary ||
              current.task.generalState?.summary ||
              'Planning the test areas.'
            "
          >
            @if (!current.task.endedAt) {
              <button appButton [disabled]="busy()" (click)="cancel()">Stop test</button>
            }
          </app-section-heading>
          <app-run-metrics
            [failedToolCalls]="current.metrics.failedToolCalls"
            [totalTokens]="current.metrics.reportedRequests ? current.metrics.totalTokens : null"
            [inputTokens]="current.metrics.inputTokens"
            [outputTokens]="current.metrics.outputTokens"
            [partial]="current.metrics.unreportedRequests > 0"
            [toolCalls]="current.metrics.toolCalls"
            [elapsedSeconds]="current.metrics.elapsedSeconds"
          />
          @if (current.metrics.unreportedRequests) {
            <p class="muted">
              Some provider requests did not report token usage. These totals are incomplete.
            </p>
          }
          <div class="panel">
            @for (run of current.runs; track run.id) {
              <a class="row" [routerLink]="['/runs', run.id]"
                ><span>{{ run.title }} · {{ run.stage }}</span
                ><app-run-status [status]="run.status"
              /></a>
            }
          </div>
          @for (candidate of current.candidates; track candidate.id) {
            <app-issue-candidate-card
              [candidate]="candidate"
              [admin]="workspaces.admin()"
              [busy]="busy()"
              [complete]="!!current.task.endedAt && current.task.status !== 'cancelled'"
              (decision)="decide(candidate.id, $event)"
            />
          } @empty {
            <p class="muted">No issue candidates recorded.</p>
          }
        </app-content-stack>
      }
    </app-content-stack>
    @if (panel()) {
      <app-workspace-side-panel
        [title]="editing() ? 'Edit test schedule' : 'New test schedule'"
        (closed)="panel.set(false)"
      >
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        <app-schedule-form
          [schedule]="editing()"
          [environments]="environments()"
          [busy]="busy()"
          (submitted)="save($event)"
        />
      </app-workspace-side-panel>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 20px;
      align-items: center;
      padding: 20px;
      border: 1px solid var(--color-border);
      border-radius: 10px;
      background: var(--color-content);
      color: var(--color-text);
      text-decoration: none;
      width: 100%;
      text-align: left;
      font: inherit;
    }
    .row p {
      margin: 8px 0 0;
      color: var(--color-muted);
    }
    .test {
      cursor: pointer;
    }
    .test:hover,
    a.row:hover {
      background: var(--color-selected);
    }
    .test > span:first-child {
      display: grid;
      gap: 8px;
    }
    .panel {
      display: grid;
      gap: 12px;
    }
    .metrics {
      display: flex;
      align-items: center;
      gap: 20px;
      flex-wrap: wrap;
    }
    .muted {
      color: var(--color-muted);
    }
    .error {
      color: var(--color-error);
    }
    .mobile-testing .row {
      border-width: 0 0 1px;
      border-radius: 0;
      background: transparent;
      padding: 9px 0 12px;
      gap: 8px;
      overflow-wrap: anywhere;
    }
    .mobile-testing .row p {
      font-size: 0.8125rem;
      margin-top: 5px;
    }
    .mobile-testing .mobile-primary {
      background: var(--color-primary);
      color: var(--color-on-primary);
    }
    .mobile-testing button {
      min-height: 44px;
    }
    .schedule-status,
    .schedule-config {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
    }
    .schedule-status {
      gap: 4px 8px;
    }
    .schedule-next-run,
    .schedule-config {
      margin: 12px 0 0;
      font-size: 0.875rem;
    }
    .schedule-config {
      gap: 10px 24px;
      padding-top: 10px;
      border-top: 1px solid var(--color-border);
    }
    .schedule-next-run dt,
    .schedule-config dt {
      color: var(--color-muted);
      font-size: 0.75rem;
    }
    .schedule-next-run dd,
    .schedule-config dd {
      margin: 3px 0 0;
    }
    .test-meta {
      display: flex;
      gap: 5px;
      flex-wrap: wrap;
    }
    .test-badge {
      display: inline-block;
      padding: 2px 6px;
      border: 1px solid var(--color-border);
      border-radius: 5px;
      color: var(--color-muted);
      font-size: 0.75rem;
    }
    .test-badge.enabled {
      color: var(--color-success);
    }
    .test-badge.failed {
      color: var(--color-error);
    }
    @media (max-width: 600px) {
      .row {
        align-items: start;
        flex-direction: column;
      }
    }
  `,
})
export class GeneralTestingPage {
  readonly mobile = input(false);

  protected readonly workspaces = inject(WorkspaceService);

  private readonly api = inject(GeneralTestingApi);
  private readonly destroy = inject(DestroyRef);

  protected readonly schedules = signal<TestSchedule[]>([]);
  protected readonly tasks = signal<GeneralTask[]>([]);
  protected readonly environments = signal<Environment[]>([]);
  protected readonly detail = signal<GeneralTestDetail | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly panel = signal(false);
  protected readonly editing = signal<TestSchedule | null>(null);

  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private workspaceId?: string;

  constructor() {
    effect(() => {
      const id = this.workspaces.active()?.id;

      if (id !== this.workspaceId) {
        this.workspaceId = id;

        this.detail.set(null);
        this.tasks.set([]);
        this.schedules.set([]);
        this.panel.set(false);

        void this.load();
      }
    });
    this.destroy.onDestroy(() => {
      this.stopped = true;

      clearTimeout(this.timer);
    });
  }
  protected environmentName(id: string) {
    return this.environments().find((item) => item.id === id)?.name || 'Environment';
  }
  protected edit(item: TestSchedule | null) {
    this.editing.set(item);
    this.error.set('');
    this.panel.set(true);
  }
  protected async load() {
    clearTimeout(this.timer);

    const id = this.workspaces.active()?.id;

    if (!id) return;

    try {
      const [schedules, tasks, environments] = await Promise.all([
        this.api.schedules(id),
        this.api.list(id),
        this.workspaces.environments(),
      ]);

      if (this.stopped || this.workspaces.active()?.id !== id) return;

      this.schedules.set(schedules);
      this.tasks.set(tasks);
      this.environments.set(environments);

      const selected = this.detail();

      if (selected) {
        const detail = await this.api.detail(id, selected.task.id);

        if (this.stopped || this.workspaces.active()?.id !== id) return;

        if (this.detail()?.task.id === selected.task.id) this.detail.set(detail);
      }

      this.error.set('');
    } catch (error) {
      this.fail(error);
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.load(), 4000);
    }
  }
  protected async open(id: string) {
    try {
      const workspaceId = this.workspaces.active()!.id;
      const detail = await this.api.detail(workspaceId, id);

      if (!this.stopped && this.workspaces.active()?.id === workspaceId) this.detail.set(detail);
    } catch (error) {
      this.fail(error);
    }
  }
  protected async save(body: Omit<TestSchedule, 'id' | 'nextRunAt' | 'lastError'>) {
    await this.mutate(async () => {
      await this.api.save(this.workspaces.active()!.id, body, this.editing()?.id);

      this.panel.set(false);
    });
  }
  protected async remove(id: string) {
    await this.mutate(() => this.api.remove(this.workspaces.active()!.id, id));
  }
  protected async cancel() {
    await this.mutate(() => this.api.cancel(this.workspaces.active()!.id, this.detail()!.task.id));
  }
  protected async decide(
    id: string,
    body: { accept: boolean; title: string; description: string },
  ) {
    await this.mutate(() =>
      this.api.decide(this.workspaces.active()!.id, this.detail()!.task.id, id, body),
    );
  }
  private async mutate(action: () => Promise<unknown>) {
    this.busy.set(true);

    try {
      await action();

      await this.load();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
  private fail(error: unknown) {
    if (!this.stopped)
      this.error.set(
        error instanceof HttpErrorResponse
          ? error.error?.error?.message || 'Could not load general testing.'
          : 'Could not complete the operation.',
      );
  }
}
