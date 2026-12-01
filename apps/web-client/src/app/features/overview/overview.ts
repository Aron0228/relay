import { Component, inject, signal, effect, OnDestroy, ElementRef, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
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
  protected readonly snapshot = signal<DashboardSnapshot | null>(null);
  protected readonly insights = signal<DashboardInsight[]>([]);
  protected readonly environmentId = signal('');
  protected readonly days = signal(1);
  protected readonly loading = signal(false);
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
      this.environmentId.set('');
      this.snapshot.set(null);
      this.insights.set([]);
      this.reviewing.set(null);
      if (id) void this.initialize(id);
    });
  }
  private async initialize(id: string) {
    try {
      const environments = await this.workspaces.request<Environment[]>(
        'GET',
        `/workspaces/${id}/environments`,
      );
      if (this.workspaces.active()?.id !== id || this.closed) return;
      this.environments.set(environments);
      await this.load();
    } catch {
      if (this.workspaces.active()?.id === id && !this.closed)
        this.error.set('Could not load dashboard environments.');
    }
  }
  protected selectEnvironment(id: string) {
    this.environmentId.set(id);
    this.snapshot.set(null);
    this.insights.set([]);
    this.reviewing.set(null);
    void this.load();
  }
  protected selectDays(days: number) {
    this.days.set(days);
    this.snapshot.set(null);
    void this.load();
  }
  protected async load() {
    clearTimeout(this.timer);
    const id = this.workspaces.active()?.id;
    if (!id) return;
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
  protected async generate() {
    const id = this.workspaces.active()?.id;
    if (!id || this.generating()) return;
    this.generating.set(true);
    this.error.set('');
    try {
      await this.workspaces.request('POST', `/workspaces/${id}/dashboard/insights`, {
        environmentId: this.environmentId(),
        days: this.days(),
        requestId: crypto.randomUUID(),
      });
      if (this.workspaces.active()?.id === id) await this.load();
    } catch (error) {
      if (this.workspaces.active()?.id === id) this.error.set(this.message(error));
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
