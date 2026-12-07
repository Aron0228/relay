import { ActionRow } from '../../shared/layout';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  effect,
  inject,
  signal,
  TemplateRef,
  untracked,
  viewChild,
} from '@angular/core';
import { LucideDynamicIcon, LucideChevronRight, LucideRefreshCw } from '@lucide/angular';
import { RouterLink } from '@angular/router';
import { ExecutionService } from '../execution/execution.service';
import { Run } from '../execution/execution.models';
import { RunStatusBadge } from '../execution/components/run-status';
import { StartRun } from '../execution/components/start-run';
import { RelaySearch } from '../../shared/relay-search';
import { WorkspaceService } from '../workspace/workspace.service';

@Component({
  selector: 'app-runs',
  imports: [
    RouterLink,
    DatePipe,
    RunStatusBadge,
    StartRun,
    ActionRow,
    RelaySearch,
    LucideDynamicIcon,
  ],
  styleUrls: ['../execution/execution.css', '../../shared/mobile-index.css'],
  template: `
    <ng-template #refreshAction>
      <button
        class="index-refresh"
        type="button"
        aria-label="Refresh runs"
        [disabled]="loading()"
        (click)="refresh()"
      >
        <svg [lucideIcon]="refreshIcon" [size]="18" aria-hidden="true"></svg>
      </button>
    </ng-template>
    <div class="toolbar index-toolbar">
      <app-relay-search
        label="Search runs"
        placeholder="Search runs…"
        [value]="query()"
        (changed)="search($event)"
      />
      <app-action-row>
        <a class="button" routerLink="/general-tests">General tests and schedules</a>
        <app-start-run />
      </app-action-row>
    </div>
    @if (error()) {
      <p class="error" role="alert">
        {{ error() }} <button type="button" (click)="refresh()">Retry</button>
      </p>
    }
    @if (loading() && runs().length) {
      <p class="index-progress" role="status">Refreshing runs…</p>
    }
    <div class="panel index-list" [attr.aria-busy]="loading()">
      @for (run of runs(); track run.id) {
        <a class="run-row index-row" [routerLink]="['/runs', run.id]">
          <span class="identifier index-desktop">#{{ run.id.slice(0, 8) }}</span>
          <span class="info index-info">
            <strong>{{ run.title }}</strong>
            <span class="index-meta">
              <span class="index-mobile">#{{ run.id.slice(0, 8) }} · </span>
              <time [attr.datetime]="run.createdAt">{{ run.createdAt | date: 'medium' }}</time>
            </span>
          </span>
          <app-run-status class="index-status" [status]="run.status" [mobileCompact]="true" />
          <svg
            class="index-mobile index-chevron"
            [lucideIcon]="chevron"
            [size]="16"
            aria-hidden="true"
          ></svg>
        </a>
      } @empty {
        @if (!error()) {
          <div class="empty index-empty">
            <span role="status">{{
              loading()
                ? 'Loading runs…'
                : query().trim()
                  ? 'No matching runs.'
                  : 'No runs in this workspace.'
            }}</span>
            @if (!loading() && query().trim()) {
              <button type="button" class="index-clear" (click)="search('')">Clear search</button>
            }
          </div>
        }
      }
    </div>
    @if (cursor()) {
      <button class="load-more" type="button" [disabled]="loading()" (click)="load(true)">
        Load more
      </button>
    }
  `,
})
export class RunsPage {
  private readonly api = inject(ExecutionService);
  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);

  readonly mobileHeaderActions = viewChild<TemplateRef<unknown>>('refreshAction');

  protected readonly chevron = LucideChevronRight;
  protected readonly refreshIcon = LucideRefreshCw;
  protected readonly runs = signal<Run[]>([]);
  protected readonly cursor = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly query = signal('');

  private timer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private pages = 1;

  constructor() {
    effect(() => {
      const workspaceId = this.workspaces.active()?.id;

      this.revision++;

      clearTimeout(this.timer);

      this.pages = 1;

      untracked(() => {
        this.runs.set([]);
        this.cursor.set(null);
        this.loading.set(false);
        this.error.set('');

        if (workspaceId) void this.load();
      });
    });
    this.destroy.onDestroy(() => {
      clearTimeout(this.timer);

      this.revision++;
    });
  }

  protected search(value: string) {
    if (this.query() === value) return;

    this.query.set(value);

    this.revision++;

    clearTimeout(this.timer);

    this.pages = 1;

    this.runs.set([]);
    this.cursor.set(null);
    this.error.set('');
    this.loading.set(true);

    this.timer = setTimeout(() => void this.load(), 250);
  }

  protected refresh() {
    if (!this.loading() && this.workspaces.active()) void this.load();
  }

  protected async load(more = false) {
    if (more && this.loading()) return;

    const workspaceId = this.workspaces.active()?.id;
    const revision = ++this.revision;

    this.loading.set(true);
    this.error.set('');

    const query = this.query();
    const results = new Map((more ? this.runs() : []).map((run) => [run.id, run]));
    const pages = more ? 1 : this.pages;

    let cursor = more ? (this.cursor() ?? undefined) : undefined;
    let loaded = 0;

    try {
      do {
        const page = await this.api.list('all', query, cursor);

        if (revision !== this.revision || this.workspaces.active()?.id !== workspaceId) return;

        for (const run of page.items) results.set(run.id, run);

        cursor = page.nextCursor ?? undefined;
        loaded++;
      } while (cursor && loaded < pages);
      this.runs.set([...results.values()]);
      this.cursor.set(cursor ?? null);

      this.pages = more ? this.pages + loaded : loaded;
    } catch {
      if (revision === this.revision) this.error.set('Could not load runs.');
    } finally {
      if (revision === this.revision) this.loading.set(false);
    }
  }
}
