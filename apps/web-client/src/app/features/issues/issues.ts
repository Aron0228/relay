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
import { ActivatedRoute, RouterLink } from '@angular/router';
import { WorkspaceService } from '../workspace/workspace.service';
import { IssueService } from './issue.service';
import { IssueItem } from './issue.models';
import { IssueStatus } from './components/issue-status';
import { RelaySearch } from '../../shared/relay-search';

@Component({
  selector: 'app-issues',
  imports: [RouterLink, IssueStatus, LucideDynamicIcon, RelaySearch],
  styleUrls: ['./issues.css', '../../shared/mobile-index.css'],
  template: `
    <ng-template #refreshAction>
      <button
        class="index-refresh"
        type="button"
        [attr.aria-label]="'Refresh ' + label"
        [disabled]="busy()"
        (click)="refresh()"
      >
        <svg [lucideIcon]="refreshIcon" [size]="18" aria-hidden="true"></svg>
      </button>
    </ng-template>
    <div class="toolbar index-toolbar">
      <app-relay-search
        [label]="'Search ' + label"
        [placeholder]="'Search ' + label + '…'"
        [value]="search()"
        (changed)="searchChanged($event)"
      />
      <button class="index-desktop" type="button" (click)="refresh()" [disabled]="busy()">
        Refresh
      </button>
    </div>
    @if (error()) {
      <p class="error" role="alert">
        {{ error() }} <button type="button" (click)="refresh()">Retry</button>
      </p>
    }
    @if (busy() && items().length) {
      <p class="index-progress" role="status">Refreshing {{ label }}…</p>
    }
    <section class="panel index-list" [attr.aria-busy]="busy()">
      @for (issue of items(); track issue.id) {
        <a class="issue-row index-row" [routerLink]="['/' + resource, issue.id]">
          <span class="muted index-desktop">#{{ issue.number }}</span>
          <div class="row-info index-info">
            <strong>{{ issue.title }}</strong>
            <span class="muted index-meta">
              <span class="index-mobile">#{{ issue.number }} · </span>{{ issue.repository }}
            </span>
          </div>
          <app-issue-status
            class="index-status"
            [status]="issue.status"
            [outcome]="issue.outcome"
            [mobileCompact]="true"
          />
          <svg class="index-chevron" [lucideIcon]="chevron" [size]="16" aria-hidden="true"></svg>
        </a>
      } @empty {
        @if (!error()) {
          <div class="empty index-empty">
            <span role="status">{{
              busy()
                ? 'Loading ' + label + '…'
                : search().trim()
                  ? 'No matching ' + label + '.'
                  : 'No ' + label + ' in this workspace.'
            }}</span>
            @if (!busy() && search().trim()) {
              <button type="button" class="index-clear" (click)="searchChanged('')">
                Clear search
              </button>
            }
          </div>
        }
      }
    </section>
    @if (cursor()) {
      <button class="load-more" type="button" [disabled]="busy()" (click)="load(true)">
        Load more
      </button>
    }
  `,
})
export class IssuesPage {
  protected readonly chevron = LucideChevronRight;
  protected readonly refreshIcon = LucideRefreshCw;

  readonly mobileHeaderActions = viewChild<TemplateRef<unknown>>('refreshAction');

  private readonly api = inject(IssueService);

  protected readonly resource = inject(ActivatedRoute).snapshot.data['resource'] ?? 'issues';
  protected readonly label = this.resource === 'issues' ? 'issues' : 'pull requests';

  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);

  protected readonly items = signal<IssueItem[]>([]);
  protected readonly search = signal('');
  protected readonly cursor = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  private timer?: ReturnType<typeof setTimeout>;
  private debounce?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private pages = 1;
  private closed = false;

  constructor() {
    effect(() => {
      const workspaceId = this.workspaces.active()?.id;

      this.revision++;

      clearTimeout(this.timer);
      clearTimeout(this.debounce);

      this.pages = 1;

      untracked(() => {
        this.items.set([]);
        this.cursor.set(null);
        this.busy.set(false);
        this.error.set('');

        if (workspaceId) void this.load();
      });
    });
    this.destroy.onDestroy(() => {
      this.closed = true;

      clearTimeout(this.timer);
      clearTimeout(this.debounce);
    });
  }

  protected searchChanged(value: string) {
    const previous = this.search().trim();

    this.search.set(value);

    if (previous === value.trim()) return;

    this.revision++;

    clearTimeout(this.timer);
    clearTimeout(this.debounce);

    this.pages = 1;

    this.items.set([]);
    this.cursor.set(null);
    this.error.set('');
    this.busy.set(true);

    this.debounce = setTimeout(() => void this.load(), 250);
  }

  protected refresh() {
    if (!this.busy() && this.workspaces.active()) void this.load();
  }

  protected async load(more = false) {
    if (more && this.busy()) return;

    const workspaceId = this.workspaces.active()?.id;
    const revision = ++this.revision;

    clearTimeout(this.timer);

    this.busy.set(true);
    this.error.set('');

    const query = this.search();
    const results = new Map((more ? this.items() : []).map((item) => [item.id, item]));
    const pages = more ? 1 : this.pages;

    let cursor = more ? (this.cursor() ?? undefined) : undefined;
    let loaded = 0;

    try {
      do {
        const page = await this.api.list(query, cursor, this.resource);

        if (
          this.closed ||
          revision !== this.revision ||
          this.workspaces.active()?.id !== workspaceId
        )
          return;

        for (const item of page.items) results.set(item.id, item);

        cursor = page.nextCursor ?? undefined;
        loaded++;
      } while (cursor && loaded < pages);

      this.items.set([...results.values()]);
      this.cursor.set(cursor ?? null);

      this.pages = more ? this.pages + loaded : loaded;
    } catch {
      if (!this.closed && revision === this.revision)
        this.error.set(`Could not load ${this.label}. Please try again.`);
    } finally {
      if (!this.closed && revision === this.revision) {
        this.busy.set(false);

        if (this.pages === 1) this.timer = setTimeout(() => void this.load(), 5000);
      }
    }
  }
}
