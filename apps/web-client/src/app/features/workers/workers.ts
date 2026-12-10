import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ExecutionService } from '../execution/execution.service';
import { Run, WorkerAvailability } from '../execution/execution.models';
import { RunStatusBadge } from '../execution/components/run-status';
import { RunMedia } from '../execution/components/run-media';
import { WorkspaceService } from '../workspace/workspace.service';
import { StartRun } from '../execution/components/start-run';

@Component({
  selector: 'app-workers',
  host: { '(window:resize)': 'resized()' },
  imports: [RouterLink, DatePipe, DecimalPipe, RunStatusBadge, RunMedia, StartRun],
  styleUrls: ['../execution/execution.css', './workers.css'],
  template: `
    <div class="section-heading worker-heading">
      <h2>Execution capacity</h2>
      <app-start-run [capacity]="capacity()" />
    </div>
    <section class="capacity" aria-label="Execution capacity" [attr.aria-busy]="capacityLoading()">
      @if (capacity(); as current) {
        <dl>
          <div>
            <dt>Available slots</dt>
            <dd>{{ current.admissionSlots | number }}</dd>
          </div>
          <div>
            <dt>Occupied here</dt>
            <dd>{{ current.occupiedSlots | number }}</dd>
          </div>
          <div>
            <dt>Workspace limit</dt>
            <dd>{{ current.slotLimit | number }}</dd>
          </div>
          <div>
            <dt>Queued here</dt>
            <dd>{{ current.queuedRuns | number }}</dd>
          </div>
        </dl>
        <p>{{ capacityMessage(current) }}</p>
      } @else {
        <p role="status">
          {{
            capacityLoading()
              ? 'Loading worker capacity…'
              : 'Worker capacity is temporarily unavailable.'
          }}
        </p>
        @if (capacityError()) {
          <button type="button" class="capacity-retry" (click)="refresh()">Retry</button>
        }
      }
    </section>
    @if (error()) {
      <p class="error" role="alert">
        {{ error() }} <button type="button" (click)="refresh()">Retry</button>
      </p>
    }
    <div class="section-heading sessions-heading">
      <h2>Active sessions</h2>
    </div>
    <div class="grid worker-sessions">
      @for (run of active(); track run.id) {
        <article class="panel worker-card">
          <div class="section-heading">
            <a [routerLink]="['/workers', run.id]"
              ><h3>{{ run.title }}</h3></a
            >
            <app-run-status [status]="run.status" />
          </div>
          @if (target(run); as host) {
            <p class="muted session-target">{{ host }}</p>
          }
          @if (!phone()) {
            <app-run-media [run]="run" />
          }
          <a class="button observe" [routerLink]="['/workers', run.id]">Observe session</a>
        </article>
      } @empty {
        @if (loading()) {
          <p class="muted" role="status">Loading sessions…</p>
        } @else if (!error()) {
          <p class="muted empty-copy">No active sessions in this workspace.</p>
        }
      }
    </div>
    <div class="section-heading queue-heading">
      <h2>Queue</h2>
      @if (capacity(); as current) {
        <span class="muted">{{ current.queuedRuns | number }} queued</span>
      }
    </div>
    <div class="panel worker-queue">
      @for (run of queued(); track run.id) {
        <a class="run-row" [routerLink]="['/workers', run.id]">
          <span class="info">
            <strong>{{ run.title }}</strong>
            <span class="queue-meta">
              @if (target(run); as host) {
                <span>{{ host }}</span>
              }
              <time>Queued {{ run.queuedAt || run.createdAt | date: 'MMM d, HH:mm' }}</time>
            </span>
          </span>
          <app-run-status [status]="run.status" />
        </a>
      } @empty {
        @if (!loading() && !error()) {
          <p class="muted queue-empty">No runs in the queue.</p>
        }
      }
    </div>
    @if (queueCursor()) {
      <button class="load-more" type="button" [disabled]="refreshing()" (click)="moreQueue()">
        Load more queued tests
      </button>
    }
  `,
})
export class WorkersPage {
  private readonly api = inject(ExecutionService);
  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);

  protected readonly phone = signal(globalThis.innerWidth <= 700);
  protected readonly active = signal<Run[]>([]);
  protected readonly queued = signal<Run[]>([]);
  protected readonly queueCursor = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly refreshing = signal(false);
  protected readonly error = signal('');
  protected readonly capacity = signal<WorkerAvailability | null>(null);
  protected readonly capacityLoading = signal(true);
  protected readonly capacityError = signal(false);

  private timer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private closed = false;
  private queuePages = 1;

  constructor() {
    effect(() => {
      const id = this.workspaces.active()?.id;

      this.queuePages = 1;

      this.active.set([]);
      this.queued.set([]);
      this.queueCursor.set(null);
      this.capacity.set(null);
      this.capacityLoading.set(!!id);
      this.loading.set(!!id);
      this.refreshing.set(false);
      this.error.set('');
      this.capacityError.set(false);

      untracked(() => void this.refreshWorkspace(id));
    });
    this.destroy.onDestroy(() => {
      this.closed = true;
      this.revision++;

      clearTimeout(this.timer);
    });
  }

  protected resized() {
    this.phone.set(globalThis.innerWidth <= 700);
  }

  protected async refresh() {
    if (!this.refreshing()) await this.refreshWorkspace(this.workspaces.active()?.id);
  }

  private async refreshWorkspace(workspaceId?: string) {
    const revision = ++this.revision;

    clearTimeout(this.timer);

    if (!workspaceId) return;

    const current = () =>
      !this.closed && revision === this.revision && this.workspaces.active()?.id === workspaceId;

    this.refreshing.set(true);

    const capacity = this.api.availability(workspaceId).then(
      (snapshot) => {
        if (current()) {
          this.capacity.set(snapshot);
          this.capacityError.set(false);
          this.capacityLoading.set(false);
        }
      },
      () => {
        if (current()) {
          this.capacity.set(null);
          this.capacityError.set(true);
          this.capacityLoading.set(false);
        }
      },
    );

    try {
      const [active, queued] = await Promise.all([
        this.api.list('active'),
        this.api.list('queued'),
      ]);

      for (let page = 1; page < this.queuePages && queued.nextCursor && current(); page++) {
        const next = await this.api.list('queued', '', queued.nextCursor);

        queued.items.push(...next.items);
        queued.nextCursor = next.nextCursor;
      }
      if (!current()) return;

      this.active.set(active.items);
      this.queued.set(queued.items);
      this.queueCursor.set(queued.nextCursor);
      this.error.set('');
    } catch {
      if (current())
        this.error.set('Could not refresh sessions. Displayed sessions may be out of date.');
    } finally {
      if (current()) this.loading.set(false);

      await capacity;

      if (current()) {
        this.refreshing.set(false);

        this.timer = setTimeout(() => void this.refresh(), 4000);
      }
    }
  }

  protected moreQueue() {
    if (this.refreshing()) return;

    this.queuePages++;

    void this.refresh();
  }

  protected target(run: Run) {
    if (!run.targetUrl) return '';

    try {
      const {host, pathname} = new URL(run.targetUrl);
      return host ? host + (pathname === '/' ? '' : pathname) : run.targetUrl;
    } catch {
      return run.targetUrl;
    }
  }

  protected capacityMessage(current: WorkerAvailability) {
    switch (current.state) {
      case 'paused':
        return 'The worker queue is paused. New runs wait in the queue.';
      case 'no-consumers':
        return 'No worker queue consumers are connected. New runs wait in the queue.';
      case 'unknown':
        return 'Worker connection status is unavailable. Counts show scheduler capacity only.';
      default:
        return current.admissionSlots > 0
          ? 'The scheduler has room for more runs. Capacity is shared and can change before a run starts.'
          : 'No scheduler slots are available to this workspace. New runs wait in the queue.';
    }
  }
}
