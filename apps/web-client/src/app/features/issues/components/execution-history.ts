import { DatePipe } from '@angular/common';
import { Component, OnInit, computed, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideArrowUpRight,
  LucideChevronRight,
  LucideCircleCheck,
  LucideCircleHelp,
  LucideCircleMinus,
  LucideDynamicIcon,
  LucideGitPullRequest,
  LucideSearch,
} from '@lucide/angular';
import { IssueRun, IssueRunGroup } from '../issue.models';
import { issueOutcomeLabel } from './issue-status';

@Component({
  selector: 'app-execution-history',
  imports: [DatePipe, RouterLink, LucideDynamicIcon],
  styleUrl: './execution-history.css',
  template: `
    <section class="history" aria-labelledby="history-title">
      <header class="history-heading">
        <svg
          [lucideIcon]="verification() ? verificationIcon : investigationIcon"
          [size]="18"
          aria-hidden="true"
        ></svg>
        <h2 id="history-title">
          {{ verification() ? 'Verification history' : 'Investigation history' }}
        </h2>
      </header>
      <ol class="records">
        @for (record of records(); track record.investigation.id) {
          @let task = record.investigation;
          @let open = expanded().has(task.id);
          <li class="record">
            <div class="record-heading">
              <svg
                class="outcome-icon"
                [attr.data-tone]="record.tone"
                [lucideIcon]="record.icon"
                [size]="17"
                aria-hidden="true"
              ></svg>
              <div class="record-info">
                <h3>{{ record.outcome }}</h3>
                <div class="metadata">
                  <time [attr.datetime]="task.createdAt" [title]="task.createdAt | date: 'medium'">
                    {{ task.createdAt | date: 'mediumDate' }} ·
                    {{ task.createdAt | date: 'shortTime' }}
                  </time>
                  <span>{{ record.stageLabel }}</span>
                  @if (record.operational) {
                    <span class="operational" [attr.data-status]="record.operational.status">
                      {{ record.operational.label }}
                    </span>
                  }
                </div>
                @if (record.revision || record.environment) {
                  <div class="metadata context">
                    @if (record.revision) {
                      <span [title]="task.headSha"
                        >Head <code>{{ record.revision }}</code></span
                      >
                    }
                    @if (record.environment) {
                      <span [title]="task.targetUrl">{{ record.environment }}</span>
                    }
                  </div>
                }
              </div>
              @if (task.result?.summary; as summary) {
                <p class="snapshot">{{ summary }}</p>
              }
              <div class="actions">
                <button
                  type="button"
                  class="result-action"
                  (click)="viewResult.emit(task.id)"
                  [attr.aria-label]="
                    'View result for ' + record.outcome + ', ' + (task.createdAt | date: 'medium')
                  "
                >
                  View result <svg [lucideIcon]="resultIcon" [size]="14" aria-hidden="true"></svg>
                </button>
                @if (record.stages.length) {
                  <button
                    type="button"
                    class="disclosure"
                    [title]="open ? 'Hide stages' : 'Show stages'"
                    [attr.aria-expanded]="open"
                    [attr.aria-controls]="'stages-' + task.id"
                    [attr.aria-label]="
                      (open ? 'Hide' : 'Show') +
                      ' stages for ' +
                      record.outcome +
                      ', ' +
                      (task.createdAt | date: 'medium')
                    "
                    (click)="toggle(task.id)"
                  >
                    <svg [lucideIcon]="chevron" [size]="18" aria-hidden="true"></svg>
                  </button>
                }
              </div>
            </div>
            @if (record.stages.length) {
              <ol
                class="stages"
                [class.sequence]="record.stages.length > 1"
                [id]="'stages-' + task.id"
                [hidden]="!open"
              >
                @if (open) {
                  @for (stage of record.stages; track stage.key) {
                    <li class="stage">
                      <h4>{{ stage.label }}</h4>
                      <ul class="attempts">
                        @for (run of stage.runs; track run.id) {
                          <li>
                            <a class="attempt" [routerLink]="['/runs', run.id]">
                              <span class="visually-hidden"
                                >{{ stage.label }}. Open in Run Inspector.</span
                              >
                              <span class="attempt-info">
                                <strong>{{ stageResult(run) }}</strong>
                                <span class="metadata">
                                  @if (run.attempt) {
                                    <span>Attempt {{ run.attempt }}</span>
                                  }
                                  <span class="execution-status" [attr.data-status]="run.status">
                                    {{
                                      run.status === 'failed'
                                        ? 'Execution failed'
                                        : statusLabel(run.status)
                                    }}
                                  </span>
                                  <time
                                    [attr.datetime]="run.createdAt"
                                    [title]="run.createdAt | date: 'medium'"
                                  >
                                    <span class="visually-hidden"
                                      >{{ run.createdAt | date: 'mediumDate' }},
                                    </span>
                                    @if (
                                      (run.createdAt | date: 'mediumDate') !==
                                      (task.createdAt | date: 'mediumDate')
                                    ) {
                                      <span aria-hidden="true"
                                        >{{ run.createdAt | date: 'mediumDate' }} ·
                                      </span>
                                    }
                                    {{ run.createdAt | date: 'shortTime' }}
                                  </time>
                                </span>
                              </span>
                              <svg [lucideIcon]="chevron" [size]="14" aria-hidden="true"></svg>
                            </a>
                          </li>
                        }
                      </ul>
                    </li>
                  }
                }
              </ol>
            }
          </li>
        } @empty {
          <li class="empty">
            {{ verification() ? 'No verifications recorded.' : 'No investigations recorded.' }}
          </li>
        }
      </ol>
    </section>
  `,
})
export class ExecutionHistory implements OnInit {
  readonly groups = input.required<IssueRunGroup[]>();
  readonly verification = input(false);
  readonly viewResult = output<string>();

  protected readonly investigationIcon = LucideSearch;
  protected readonly verificationIcon = LucideGitPullRequest;
  protected readonly resultIcon = LucideArrowUpRight;
  protected readonly chevron = LucideChevronRight;
  protected readonly expanded = signal(new Set<string>());

  protected readonly records = computed(() =>
    this.groups().map((group) => {
      const { investigation, runs } = group;
      const stages = new Map<string, IssueRun[]>();

      for (const run of runs) {
        const key = run.stage || '';
        const attempts = stages.get(key);

        if (attempts) attempts.push(run);
        else stages.set(key, [run]);
      }

      const verdict = investigation.outcome;
      const confirmed = ['reproduced', 'fixed', 'passed'].includes(verdict ?? '');
      const negative = ['not_reproduced', 'not_fixed', 'failed'].includes(verdict ?? '');
      const status = investigation.status;
      const active = ['running', 'queued', 'pending'].includes(status) && !investigation.endedAt;
      const exceptional = runs.filter((run) =>
        ['failed', 'running', 'queued'].includes(run.status),
      );

      const operational =
        status === 'failed' || status === 'cancelled' || active
          ? { status, label: status === 'failed' ? 'Execution failed' : this.statusLabel(status) }
          : exceptional.length
            ? {
                status: exceptional.some((run) => run.status === 'failed') ? 'failed' : 'running',
                label: ['failed', 'running', 'queued']
                  .flatMap((state) => {
                    const count = exceptional.filter((run) => run.status === state).length;
                    return count ? [count + ' ' + state + (count === 1 ? ' run' : ' runs')] : [];
                  })
                  .join(', '),
              }
            : null;

      return {
        investigation,
        outcome: verdict
          ? this.verdictLabel(verdict)
          : active
            ? 'Awaiting outcome'
            : 'No outcome recorded',
        tone: confirmed ? 'confirmed' : verdict === 'inconclusive' ? 'uncertain' : 'neutral',
        icon: confirmed ? LucideCircleCheck : negative ? LucideCircleMinus : LucideCircleHelp,
        operational,
        environment: this.environment(investigation.targetUrl),
        revision: this.verification() ? investigation.headSha?.slice(0, 8) : undefined,
        stageLabel:
          stages.size === 0
            ? 'No stage runs recorded'
            : stages.size +
              (stages.size === 1 ? ' stage' : ' stages') +
              (stages.size < runs.length ? ' · ' + runs.length + ' attempts' : ''),
        stages: Array.from(stages, ([key, attempts]) => ({
          key,
          label: key ? this.humanize(key) : 'Stage run',
          runs: attempts,
        })),
      };
    }),
  );

  ngOnInit() {
    // The API returns records newest first, with an optional selected snapshot prepended.
    const newest = this.groups().reduce<IssueRunGroup | undefined>(
      (latest, group) =>
        !latest ||
        Date.parse(group.investigation.createdAt) > Date.parse(latest.investigation.createdAt)
          ? group
          : latest,
      undefined,
    );

    if (newest?.runs.length) this.expanded.set(new Set([newest.investigation.id]));
  }

  protected toggle(id: string) {
    this.expanded.update((current) => {
      const next = new Set(current);

      if (next.has(id)) next.delete(id);
      else next.add(id);

      return next;
    });
  }

  protected stageResult(run: IssueRun) {
    const verdict = run.result?.verdict;

    if (verdict === 'inconclusive') return 'Inconclusive';
    if (verdict) return this.verdictLabel(verdict);

    return ['queued', 'running'].includes(run.status) ? 'Result pending' : 'No stage result';
  }

  protected statusLabel(status: string) {
    if (status === 'running') return 'In progress';

    return this.humanize(status);
  }

  private verdictLabel(verdict: string) {
    return this.humanize(issueOutcomeLabel(verdict));
  }

  private humanize(value: string) {
    const words = value.replaceAll('_', ' ');

    return words.charAt(0).toUpperCase() + words.slice(1);
  }

  private environment(url?: string | null) {
    if (!url) return '';

    try {
      return new URL(url).host || url;
    } catch {
      return url;
    }
  }
}
