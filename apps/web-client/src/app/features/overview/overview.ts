import {
  Component,
  inject,
  signal,
  effect,
  OnDestroy,
  ElementRef,
  TemplateRef,
  computed,
  viewChild,
} from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { WorkspaceService, Environment } from '../workspace/workspace.service';
import { ContentStack, SectionHeading, ActionRow } from '../../shared/layout';
import { SelectField } from '../../shared/select-field';
import { AppButton } from '../../shared/app-button';
import { MetricCard } from './components/metric-card';
import { DashboardInsightCard } from './components/dashboard-insight';
import { DailyChart } from './components/daily-chart';
import { LucideDynamicIcon, LucideRefreshCw, LucideSparkle } from '@lucide/angular';
import { DashboardSnapshot, DashboardInsight, MetricTotals } from './dashboard.models';

@Component({
  selector: 'app-overview',
  imports: [
    DatePipe,
    NgTemplateOutlet,
    LucideDynamicIcon,
    FormsModule,
    ContentStack,
    SectionHeading,
    ActionRow,
    SelectField,
    AppButton,
    DashboardInsightCard,
    MetricCard,
    DailyChart,
  ],
  templateUrl: './overview.html',
  styleUrl: './overview.css',
})
export class OverviewPage implements OnDestroy {
  protected readonly refreshIcon = LucideRefreshCw;
  protected readonly sparkleIcon = LucideSparkle;
  protected readonly workspaces = inject(WorkspaceService);
  protected readonly baseUrl = globalThis.location.origin;
  protected readonly environments = signal<Environment[]>([]);

  readonly mobileHeaderActions = viewChild<TemplateRef<unknown>>('refreshAction');

  protected readonly reportEnd = computed(() => {
    const until = this.snapshot()?.until;
    return until ? Date.parse(until) - 86_400_000 : null;
  });
  protected readonly snapshot = signal<DashboardSnapshot | null>(null);
  protected readonly insights = signal<DashboardInsight[]>([]);
  protected readonly environmentId = signal('');
  protected readonly days = signal(1);
  protected readonly loading = signal(true);
  protected readonly insightError = signal('');

  private environmentsLoaded = false;

  protected readonly generating = signal(false);
  protected readonly error = signal('');
  protected readonly reviewing = signal<DashboardInsight | null>(null);
  protected readonly reviewError = signal('');
  protected readonly publishing = signal(false);

  protected issueTitle = '';
  protected issueBody = '';

  private readonly reviewDialog = viewChild<ElementRef<HTMLDialogElement>>('reviewDialog');

  private timer?: ReturnType<typeof setTimeout>;
  private closed = false;
  private version = 0;

  constructor() {
    effect(() => {
      const dialog = this.reviewDialog()?.nativeElement;

      if (!this.reviewing() && dialog?.open) dialog.close();
    });

    effect(() => {
      const id = this.workspaces.active()?.id;

      this.version++;
      this.environmentsLoaded = false;

      this.environments.set([]);
      this.environmentId.set('');
      this.insightError.set('');
      this.snapshot.set(null);
      this.insights.set([]);
      this.reviewing.set(null);

      if (id) void this.initialize(id);
      else this.loading.set(false);
    });
  }
  private async initialize(id: string) {
    const version = ++this.version;

    this.loading.set(true);
    this.error.set('');

    try {
      const environments = await this.workspaces.request<Environment[]>(
        'GET',
        `/workspaces/${id}/environments`,
      );

      if (version !== this.version || this.closed) return;

      this.environmentsLoaded = true;
      this.environments.set(environments);

      await this.load();
    } catch {
      if (version === this.version && !this.closed) {
        this.error.set('Could not load dashboard environments.');
        this.loading.set(false);
      }
    }
  }
  protected openFilter(select: HTMLSelectElement) {
    select.focus();
    try {
      select.showPicker?.();
    } catch {
      // The focused select remains available when the browser restricts opening its picker.
    }
  }

  protected selectEnvironment(id: string) {
    this.environmentId.set(id);
    this.insightError.set('');
    this.snapshot.set(null);
    this.insights.set([]);
    this.reviewing.set(null);

    void this.load();
  }
  protected selectDays(days: number) {
    this.days.set(days);
    this.insightError.set('');
    this.snapshot.set(null);

    void this.load();
  }
  protected async load() {
    clearTimeout(this.timer);

    const id = this.workspaces.active()?.id;

    if (!id) return;
    if (!this.environmentsLoaded) return this.initialize(id);

    const version = ++this.version;

    this.loading.set(true);
    this.error.set('');

    try {
      const query = `days=${this.days()}${this.environmentId() ? `&environmentId=${this.environmentId()}` : ''}`;
      const [snapshot, insights] = await Promise.all([
        this.workspaces.request<DashboardSnapshot>('GET', `/workspaces/${id}/dashboard?${query}`),
        this.workspaces.request<DashboardInsight[]>(
          'GET',
          `/workspaces/${id}/dashboard/insights${this.environmentId() ? `?environmentId=${this.environmentId()}` : ''}`,
        ),
      ]);

      if (version !== this.version || this.closed) return;

      this.snapshot.set(snapshot);
      this.insights.set(insights);

      if (
        insights.some(
          (item) =>
            item.status === 'pending' ||
            ['pending', 'sending'].includes(item.publicationStatus) ||
            (item.publicationStatus === 'failed' && item.publicationAttempts < 5),
        )
      )
        this.timer = setTimeout(() => void this.load(), 5000);
    } catch (error) {
      if (version === this.version) this.error.set(this.message(error));
    } finally {
      if (version === this.version) this.loading.set(false);
    }
  }
  protected rate(value: number, total: number) {
    return total ? (value / total) * 100 : null;
  }
  protected average(data: MetricTotals) {
    return data.timedRuns ? data.durationSeconds / data.timedRuns : null;
  }
  protected tokens(data: MetricTotals) {
    const tokens = data.inputTokens + data.outputTokens;
    const incomplete = data.runsWithoutUsage > 0 || data.unreportedRequests > 0;

    return data.runs > 0 && (tokens > 0 || !incomplete) ? tokens : null;
  }
  protected toolFailures(data: MetricTotals) {
    return data.runs > data.withoutResult ? data.failedToolCalls : null;
  }

  protected async generate() {
    const id = this.workspaces.active()?.id;

    if (!id || this.generating()) return;

    const environment = this.environmentId();
    const days = this.days();

    this.generating.set(true);
    this.insightError.set('');

    try {
      await this.workspaces.request('POST', `/workspaces/${id}/dashboard/insights`, {
        environmentId: environment,
        days,
        requestId: crypto.randomUUID(),
      });

      if (this.workspaces.active()?.id === id) await this.load();
    } catch (error) {
      if (
        this.workspaces.active()?.id === id &&
        this.environmentId() === environment &&
        this.days() === days
      ) {
        this.insightError.set(this.message(error));
      }
    } finally {
      this.generating.set(false);
    }
  }
  protected hasPendingInsight() {
    return this.insights().some((item) => item.status === 'pending');
  }

  protected environmentName(id = this.environmentId()) {
    return this.environments().find((item) => item.id === id)?.name ?? 'All environments';
  }

  protected review(insight: DashboardInsight) {
    this.issueTitle = insight.issueTitle ?? 'Recurring issue observed during automated tests';
    this.issueBody = insight.issueBody ?? insight.answer?.answer ?? '';

    this.reviewError.set('');
    this.reviewing.set(insight);

    queueMicrotask(() => this.reviewDialog()?.nativeElement.showModal());
  }
  protected async approve(insight: DashboardInsight) {
    const id = this.workspaces.active()?.id;

    if (!id) return;

    this.publishing.set(true);

    try {
      await this.workspaces.request(
        'POST',
        `/workspaces/${id}/dashboard/insights/${insight.id}/approve`,
        { approve: true, title: this.issueTitle, description: this.issueBody },
      );

      this.reviewing.set(null);

      if (this.workspaces.active()?.id === id) await this.load();
    } catch (error) {
      this.reviewError.set(this.message(error));
    } finally {
      this.publishing.set(false);
    }
  }

  private message(error: unknown) {
    return (
      (error as { error?: { error?: { message?: string } } }).error?.error?.message ??
      'The dashboard operation failed. Please try again.'
    );
  }

  ngOnDestroy() {
    this.closed = true;

    clearTimeout(this.timer);
  }
}
