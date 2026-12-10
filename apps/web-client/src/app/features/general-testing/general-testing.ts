import { Component, computed, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ContentStack, SectionHeading, ActionRow } from '../../shared/layout';
import { AppButton } from '../../shared/app-button';
import { SelectField } from '../../shared/select-field';
import { WorkspaceService, Environment } from '../workspace/workspace.service';
import { WorkspaceSidePanel } from '../workspace/components/workspace-side-panel';
import { GeneralTestingApi } from './general-testing.service';
import { GeneralTask, TestSchedule } from './general-testing.models';
import { ScheduleForm } from './schedule-form';

@Component({
  selector: 'app-general-testing',
  imports: [
    DatePipe,
    ContentStack,
    SectionHeading,
    ActionRow,
    AppButton,
    SelectField,
    WorkspaceSidePanel,
    ScheduleForm,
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
            mobile() ? '' : 'Track general test status and outcomes.'
          "
        >
          <app-action-row>
            <button appButton [disabled]="busy()" (click)="openRunForm()">Run now</button>
            <button appButton [disabled]="busy()" (click)="load()">Refresh</button>
          </app-action-row>
        </app-section-heading>
        @for (task of tasks(); track task.id) {
          <div class="row test">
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
          </div>
        } @empty {
          <p class="muted">No general tests yet.</p>
        }
      </app-content-stack>
    </app-content-stack>
    @if (panel()) {
      <app-workspace-side-panel
        [title]="
          panel() === 'run' ? 'Run general test' : editing() ? 'Edit test schedule' : 'New test schedule'
        "
        (closed)="panel.set(null)"
      >
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
        @if (panel() === 'run') {
          @if (runnableEnvironments().length) {
            <form
              class="run-form"
              (submit)="$event.preventDefault(); runNow(runEnvironment.value, runInstructions.value)"
            >
              <label>
                Environment
                <app-select-field>
                  <select #runEnvironment name="environment" required>
                    <option value="" disabled>Select an environment</option>
                    @for (environment of runnableEnvironments(); track environment.id) {
                      <option [value]="environment.id">{{ environment.name }}</option>
                    }
                  </select>
                </app-select-field>
              </label>
              <label>
                Test instructions (optional)
                <textarea
                  name="instructions"
                  #runInstructions
                  maxlength="4000"
                  rows="4"
                ></textarea>
              </label>
              <app-action-row>
                <button appButton type="submit" [disabled]="busy()">
                  {{ busy() ? 'Starting…' : 'Start general test' }}
                </button>
              </app-action-row>
            </form>
          } @else {
            <p class="muted">
              Add an environment with a base URL and a connected repository to run a general test.
            </p>
          }
        } @else {
          <app-schedule-form
            [schedule]="editing()"
            [environments]="environments()"
            [busy]="busy()"
            (submitted)="save($event)"
          />
        }
      </app-workspace-side-panel>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .run-form {
      display: grid;
      gap: 20px;
    }
    .run-form label {
      display: grid;
      gap: 8px;
    }
    .run-form textarea {
      box-sizing: border-box;
      width: 100%;
      padding: 12px;
      background: var(--color-content);
      color: var(--color-text);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      font: inherit;
      resize: vertical;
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
      box-sizing: border-box;
      width: 100%;
      text-align: left;
      font: inherit;
    }
    .row p {
      margin: 8px 0 0;
      color: var(--color-muted);
    }
    .test > span:first-child {
      display: grid;
      gap: 8px;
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
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly panel = signal<'schedule' | 'run' | null>(null);
  protected readonly editing = signal<TestSchedule | null>(null);
  protected readonly runnableEnvironments = computed(() =>
    this.environments().filter((environment) => environment.baseUrl && environment.repositoryId),
  );

  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private workspaceId?: string;

  constructor() {
    effect(() => {
      const id = this.workspaces.active()?.id;

      if (id !== this.workspaceId) {
        this.workspaceId = id;

        this.tasks.set([]);
        this.schedules.set([]);
        this.environments.set([]);
        this.panel.set(null);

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
    this.panel.set('schedule');
  }
  protected openRunForm() {
    this.error.set('');
    this.panel.set('run');
  }
  protected async runNow(environmentId: string, instructions: string) {
    const workspaceId = this.workspaces.active()?.id;
    if (!workspaceId || this.busy() || !environmentId) return;

    await this.mutate(async () => {
      await this.api.runNow(workspaceId, environmentId, instructions);
      if (this.stopped || this.workspaces.active()?.id !== workspaceId) return;

      this.panel.set(null);
    });
  }
  protected async load() {
    clearTimeout(this.timer);

    const id = this.workspaces.active()?.id;

    if (!id || this.stopped) return;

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

      this.error.set('');
    } catch (error) {
      this.fail(error);
    } finally {
      if (!this.stopped) this.timer = setTimeout(() => void this.load(), 4000);
    }
  }
  protected async save(body: Omit<TestSchedule, 'id' | 'nextRunAt' | 'lastError'>) {
    await this.mutate(async () => {
      await this.api.save(this.workspaces.active()!.id, body, this.editing()?.id);

      this.panel.set(null);
    });
  }
  protected async remove(id: string) {
    await this.mutate(() => this.api.remove(this.workspaces.active()!.id, id));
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
