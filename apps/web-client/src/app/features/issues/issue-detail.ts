import { AppButton } from '../../shared/app-button';
import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { LucideDynamicIcon, LucideExternalLink } from '@lucide/angular';
import { DatePipe, TitleCasePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MarkdownContent } from '../../shared/markdown-content';
import { WorkspaceService } from '../workspace/workspace.service';
import { ExecutionHistory } from './components/execution-history';
import { issueOutcomeLabel } from './components/issue-status';
import { Investigation, IssueDetail } from './issue.models';
import { IssueService } from './issue.service';

@Component({
  selector: 'app-issue-detail',
  imports: [
    RouterLink,
    DatePipe,
    TitleCasePipe,
    AppButton,
    ExecutionHistory,
    LucideDynamicIcon,
    MarkdownContent,
  ],
  styleUrl: './investigation-report.css',
  template: `
    @if (error()) {
      <p class="error" role="alert">
        {{ error() }} <button appButton (click)="load()">Retry</button>
      </p>
    }
    @if (issue(); as item) {
      <nav class="crumb" aria-label="Breadcrumb">
        <a [routerLink]="['/', resource]">{{
          resource === 'issues' ? 'Issues' : 'Pull Requests'
        }}</a>
        <span aria-hidden="true">/</span><span>#{{ item.number }}</span>
      </nav>
      <header class="detail-heading">
        <div>
          <h1>{{ item.title }}</h1>
          <p class="muted">{{ item.repository }}</p>
        </div>
        <div class="heading-actions">
          <button appButton (click)="openGithub()">
            <svg [lucideIcon]="externalLink" [size]="16" aria-hidden="true"></svg>View on GitHub
          </button>
          @if (!item.task.endedAt) {
            <button appButton [disabled]="stopping()" (click)="cancel()">
              {{ stopping() ? 'Stopping…' : 'Stop investigation' }}
            </button>
          }
        </div>
      </header>
      <div class="tabs" role="group" aria-label="Investigation views">
        @for (
          view of resource === 'pull-requests'
            ? ['overview', 'context', 'runs']
            : ['overview', 'runs'];
          track view
        ) {
          <button [attr.aria-pressed]="tab() === view" (click)="tab.set(view)">
            {{ view | titlecase }}
          </button>
        }
      </div>
      <section class="tab-panel" [attr.aria-label]="(tab() | titlecase) + ' view'">
        @if (tab() === 'overview') {
          <section class="finding">
            <p class="label">Investigation outcome</p>
            <h2 [attr.data-outcome]="item.task.outcome">{{ findingLabel(item.task) }}</h2>
            @if (item.task.result?.summary; as summary) {
              <p class="prose">{{ summary }}</p>
            } @else if (!item.task.endedAt) {
              <p class="muted">Waiting for the next stage.</p>
            }
          </section>
          @if (item.task.result; as result) {
            @if (result.expectedBehavior || result.actualBehavior) {
              <section class="behavior-grid" aria-label="Behavior comparison">
                <div>
                  <h3>Expected behavior</h3>
                  <p class="prose">
                    {{ result.expectedBehavior || 'No expected behavior was reported.' }}
                  </p>
                </div>
                <div>
                  <h3>Observed behavior</h3>
                  <p class="prose">
                    {{ result.actualBehavior || 'No observed behavior was reported.' }}
                  </p>
                </div>
              </section>
            }
            @if (result.preconditions?.length || result.steps?.length) {
              <details class="report-section">
                <summary>Preconditions and checked steps</summary>
                @if (result.preconditions?.length) {
                  <h3>Preconditions</h3>
                  <ul>
                    @for (condition of result.preconditions; track $index) {
                      <li>{{ condition }}</li>
                    }
                  </ul>
                }
                @if (result.steps?.length) {
                  <h3>Checked steps</h3>
                  <ol>
                    @for (step of result.steps; track $index) {
                      <li>{{ step.action }}</li>
                    }
                  </ol>
                }
              </details>
            }
          }
          <section class="report-section">
            <h3>{{ resource === 'issues' ? 'Reported issue' : 'Pull request description' }}</h3>
            <div class="description">
              <app-markdown-content
                [content]="item.description || 'No description provided.'"
                [baseUrl]="item.url"
              />
            </div>
          </section>
          <details class="report-section">
            <summary>Investigation details</summary>
            <dl>
              @if (item.targetUrl) {
                <dt>Environment</dt>
                <dd>{{ item.targetUrl }}</dd>
              }
              @if (item.headSha) {
                <dt>Captured head</dt>
                <dd>
                  <code>{{ item.headSha }}</code>
                </dd>
              }
              <dt>Created</dt>
              <dd>{{ item.task.createdAt | date: 'medium' }}</dd>
              @if (item.task.endedAt) {
                <dt>Ended</dt>
                <dd>{{ item.task.endedAt | date: 'medium' }}</dd>
              }
            </dl>
          </details>
        } @else if (tab() === 'context') {
          @if (item.context; as context) {
            <div class="context-content">
              <p class="muted">
                Context {{ context.status }}
                @if (context.headSha) {
                  · <code>{{ context.headSha }}</code>
                }
              </p>
              @if (context.model) {
                <p class="muted">
                  {{ context.model }}
                  @if (context.promptVersion) {
                    · {{ context.promptVersion }}
                  }
                </p>
              }
              @if (context.error) {
                <p class="error">{{ context.error }}</p>
              }
              @if (context.data; as data) {
                <h3>Test objective</h3>
                <p>{{ data.summary }}</p>
                <h3>Affected surfaces</h3>
                <ul>
                  @for (surface of data.affectedSurfaces; track $index) {
                    <li>{{ surface }}</li>
                  }
                </ul>
                <h3>Preconditions</h3>
                <ul>
                  @for (condition of data.preconditions; track $index) {
                    <li>{{ condition }}</li>
                  }
                </ul>
                <h3>Planned checks</h3>
                <ol>
                  @for (step of data.steps; track $index) {
                    <li>{{ step }}</li>
                  }
                </ol>
                <h3>Expected behavior</h3>
                <p>{{ data.expectedBehavior }}</p>
                <h3>Uncertainties</h3>
                <ul>
                  @for (uncertainty of data.uncertainties; track $index) {
                    <li>{{ uncertainty }}</li>
                  } @empty {
                    <li>None reported.</li>
                  }
                </ul>
              }
              <h3>Captured sources</h3>
              @for (source of context.sources; track source.id) {
                <details class="result-block">
                  <summary>
                    {{ source.kind }} · {{ source.id }}{{ source.truncated ? ' · Truncated' : '' }}
                  </summary>
                  <a [href]="source.url" target="_blank" rel="noopener noreferrer"
                    >View source on GitHub</a
                  >
                  <pre class="source-content">{{ source.content }}</pre>
                </details>
              }
            </div>
          } @else {
            <p class="muted">
              {{
                item.task.endedAt
                  ? 'No context was recorded for this investigation.'
                  : 'Waiting for context collection.'
              }}
            </p>
          }
        } @else {
          <app-execution-history
            [groups]="item.runGroups"
            [verification]="resource === 'pull-requests'"
            (viewResult)="showOverview($event)"
          />
        }
      </section>
    } @else if (!error()) {
      <p class="muted">Loading {{ resource === 'issues' ? 'issue' : 'pull request' }}…</p>
    }
  `,
})
export class IssueDetailPage implements OnInit {
  protected readonly externalLink = LucideExternalLink;

  private readonly api = inject(IssueService);
  private readonly route = inject(ActivatedRoute);

  protected readonly resource = this.route.snapshot.data['resource'] ?? 'issues';

  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);

  protected readonly issue = signal<IssueDetail | null>(null);
  protected readonly tab = signal('overview');
  protected readonly error = signal('');
  protected readonly stopping = signal(false);

  private readonly id = this.route.snapshot.paramMap.get('id')!;

  private taskId = this.route.snapshot.queryParamMap.get('taskId') ?? undefined;
  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private revision = 0;

  constructor() {
    this.destroy.onDestroy(() => {
      this.closed = true;

      clearTimeout(this.timer);
    });
  }
  ngOnInit() {
    void this.load();
  }

  protected findingLabel(task: Investigation) {
    if (task.outcome === 'passed') return 'Passed';
    if (task.outcome === 'failed') return 'Failed';
    if (task.outcome) return issueOutcomeLabel(task.outcome);
    if (task.status === 'cancelled') return 'Investigation cancelled';
    if (task.status === 'failed') return 'Investigation failed';

    return task.endedAt || task.status === 'completed'
      ? 'No outcome reported'
      : task.status === 'queued'
        ? 'Investigation queued'
        : 'Investigation in progress';
  }

  protected async load() {
    const revision = ++this.revision;

    clearTimeout(this.timer);

    this.error.set('');

    try {
      const issue = await this.api.get(this.id, this.taskId, this.resource);

      if (this.closed || revision !== this.revision) return;

      if (issue.workspaceId !== this.workspaces.active()?.id)
        this.workspaces.activate(issue.workspaceId);

      this.issue.set(issue);
    } catch {
      if (!this.closed && revision === this.revision)
        this.error.set('Could not load this investigation. Check your access and try again.');
    } finally {
      if (!this.closed && revision === this.revision)
        this.timer = setTimeout(() => {
          void this.load();
        }, 3000);
    }
  }

  protected jumpToView(view: string) {
    this.tab.set(view);

    window.scrollTo({ top: 0 });
  }

  protected showOverview(taskId: string) {
    this.taskId = taskId;
    this.jumpToView('overview');

    void this.load();
  }

  protected openGithub() {
    const url = this.issue()?.url;

    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  protected async cancel() {
    const task = this.issue()?.task;

    if (!task) return;

    this.stopping.set(true);
    try {
      await this.api.cancel(task.id);

      await this.load();
    } catch {
      this.error.set('Could not stop the investigation.');
    } finally {
      this.stopping.set(false);
    }
  }
}
