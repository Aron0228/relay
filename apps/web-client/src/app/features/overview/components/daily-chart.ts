import {
  Component,
  input,
  output,
  computed,
  signal,
  viewChild,
  ElementRef,
  afterNextRender,
  inject,
  DestroyRef,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { DashboardSnapshot } from '../dashboard.models';

const horizontalPadding = 32 + 12;

@Component({
  selector: 'app-daily-chart',
  imports: [DatePipe],
  template: ` <figure>
    <figcaption>
      <h2>Run activity</h2>
      <div class="legend" [class.compact-state]="compactState()">
        <span><i class="runs-key"></i>Runs</span
        ><span><i class="failed-key"></i>Technical failures</span>
        @if (hasMissing()) {
          <span>– Data unavailable</span>
        }
      </div>
    </figcaption>
    @if (!hasActivity()) {
      <p class="empty">
        {{
          hasMissing()
            ? 'Some daily data is unavailable.'
            : 'No activity in this period. Today’s runs appear after the next daily update.'
        }}
      </p>
    }
    @if (!hasActivity() && !hasMissing()) {
      <button class="change-period" type="button" (click)="changePeriod.emit()">
        Change period
      </button>
    } @else if (points().length === 1 && points()[0].values; as day) {
      <dl class="single-day">
        <div>
          <dt>Runs</dt>
          <dd>{{ day.runs }}</dd>
        </div>
        <div>
          <dt>Technical failures</dt>
          <dd>{{ day.failed }}</dd>
        </div>
      </dl>
    }
    <div
      class="plot"
      #plot
      [class.no-activity]="!hasActivity() && !hasMissing()"
      [class.compact-state]="compactState()"
    >
      @if (!hasActivity() && !hasMissing()) {
        <div class="zero-period">
          <span>{{ data().since + 'T00:00:00Z' | date: 'MMM d' : 'UTC' }}</span
          ><span>{{ points().at(-1)?.day + 'T00:00:00Z' | date: 'MMM d' : 'UTC' }}</span>
        </div>
      }
      <svg
        [attr.viewBox]="'0 0 ' + width() + ' 190'"
        role="group"
        aria-label="Daily runs, including technical failures. Use left and right arrows to inspect dates."
      >
        @for (tick of ticks(); track tick) {
          <line
            x1="32"
            [attr.x2]="width() - 12"
            [attr.y1]="y(tick)"
            [attr.y2]="y(tick)"
            class="gridline"
          />
          <text x="23" [attr.y]="y(tick) + 3" text-anchor="end" class="axis">{{ tick }}</text>
        }
        @for (day of points(); track day.day; let i = $index) {
          <g
            role="button"
            [attr.tabindex]="i === focusIndex() ? 0 : -1"
            [attr.aria-label]="dayLabel(day)"
            (mouseenter)="active.set(i)"
            (mouseleave)="active.set(null)"
            (focus)="active.set(i)"
            (blur)="active.set(null)"
            (click)="active.set(i)"
            (keydown)="navigate($event, i)"
          >
            <rect
              [attr.x]="32 + i * step()"
              y="10"
              [attr.width]="step()"
              height="146"
              fill="transparent"
            />
            @if (day.values; as values) {
              <rect
                [attr.x]="x(i)"
                [attr.y]="y(values.runs)"
                [attr.width]="barWidth()"
                [attr.height]="(values.runs / maximum()) * 140"
                rx="2"
                class="runs"
              />
              <rect
                [attr.x]="x(i)"
                [attr.y]="y(values.failed)"
                [attr.width]="barWidth()"
                [attr.height]="(values.failed / maximum()) * 140"
                rx="2"
                class="failed"
              />
              @if (!values.runs) {
                <circle [attr.cx]="x(i) + barWidth() / 2" cy="154" r="1.5" class="zero" />
              }
            } @else {
              <line
                [attr.x1]="x(i)"
                [attr.x2]="x(i) + barWidth()"
                y1="148"
                y2="148"
                class="missing"
              />
            }
            @if (active() === i) {
              <line
                [attr.x1]="32 + (i + 0.5) * step()"
                [attr.x2]="32 + (i + 0.5) * step()"
                y1="10"
                y2="156"
                class="crosshair"
              />
            }
          </g>
        }
        @for (i of dateTicks(); track i) {
          <text [attr.x]="32 + (i + 0.5) * step()" y="180" text-anchor="middle" class="axis">
            {{ points()[i].day + 'T00:00:00Z' | date: 'MMM d' : 'UTC' }}
          </text>
        }
      </svg>
      @if (selected(); as day) {
        <div class="chart-tooltip" role="status" [style.left.%]="tooltipLeft()">
          <strong>{{ day.day + 'T00:00:00Z' | date: 'EEE, MMM d' : 'UTC' }} · UTC</strong>
          @if (day.values; as values) {
            <span
              >Runs <b>{{ values.runs }}</b></span
            ><span
              >Technical failures <b>{{ values.failed }}</b></span
            ><span
              >Inconclusive <b>{{ values.inconclusive }}</b></span
            >
          } @else {
            <span>Data unavailable</span>
          }
        </div>
      }
    </div>
    <details [class.no-activity]="!hasActivity() && !hasMissing()">
      <summary>View daily values <span>UTC</span></summary>
      <div class="table">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Runs</th>
              <th>Technical failures</th>
              <th>Inconclusive</th>
            </tr>
          </thead>
          <tbody>
            @for (day of points(); track day.day) {
              <tr>
                <td>{{ day.day + 'T00:00:00Z' | date: 'MMM d, y' : 'UTC' }}</td>
                <td>{{ day.values?.runs ?? 'Unavailable' }}</td>
                <td>{{ day.values?.failed ?? '—' }}</td>
                <td>{{ day.values?.inconclusive ?? '—' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </details>
  </figure>`,
  styleUrl: './daily-chart.css',
})
export class DailyChart {
  readonly changePeriod = output<void>();
  readonly data = input.required<DashboardSnapshot>();

  protected readonly width = signal(720);

  private readonly plot = viewChild<ElementRef<HTMLElement>>('plot');
  private readonly destroy = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      const element = this.plot()?.nativeElement;

      if (!element || typeof ResizeObserver === 'undefined') return;

      const observer = new ResizeObserver(([entry]) => {
        const width = entry.contentRect.width;

        // The mobile summary hides the plot, which the observer measures as zero.
        if (width > horizontalPadding) this.width.set(width);
      });
      observer.observe(element);

      this.destroy.onDestroy(() => observer.disconnect());
    });
  }

  protected readonly active = signal<number | null>(null);
  protected readonly focusIndex = signal(0);
  protected readonly points = computed(() => {
    const data = this.data(),
      start = Date.parse(data.since),
      end = Date.parse(data.until);

    const values = new Map(data.days.map((day) => [day.day, day]));
    const count = Math.min(90, Math.max(0, Math.round((end - start) / 86400000)));

    return Array.from({ length: count }, (_, i) => {
      const day = new Date(start + i * 86400000).toISOString().slice(0, 10);
      return { day, values: values.get(day) };
    });
  });
  protected readonly maximum = computed(() => {
    const peak = Math.max(1, ...this.points().map((day) => day.values?.runs ?? 0));
    const unit = Math.pow(10, Math.floor(Math.log10(peak)));
    const step = Math.max(1, Math.ceil(peak / unit / 4) * unit);

    return Math.ceil(peak / step) * step;
  });
  protected readonly ticks = computed(() => {
    const max = this.maximum(),
      step = Math.max(1, Math.ceil(max / 4));

    return [
      ...new Set([
        0,
        ...Array.from({ length: Math.floor(max / step) }, (_, i) => (i + 1) * step),
        max,
      ]),
    ];
  });
  protected readonly step = computed(
    () => (this.width() - horizontalPadding) / Math.max(1, this.points().length),
  );
  protected readonly barWidth = computed(() => Math.min(32, this.step() * 0.72));
  protected readonly dateTicks = computed(() =>
    [
      ...new Set([
        0,
        Math.floor((this.points().length - 1) / 3),
        Math.floor(((this.points().length - 1) * 2) / 3),
        this.points().length - 1,
      ]),
    ].filter((i) => i >= 0),
  );
  protected readonly selected = computed(() =>
    this.active() === null ? null : this.points()[this.active()!],
  );
  protected readonly tooltipLeft = computed(() =>
    Math.max(5, Math.min(65, ((this.active() ?? 0) / Math.max(1, this.points().length)) * 100)),
  );
  protected readonly hasActivity = computed(() =>
    this.points().some((day) => (day.values?.runs ?? 0) > 0),
  );
  protected readonly compactState = computed(
    () => !this.hasMissing() && (!this.hasActivity() || this.points().length === 1),
  );
  protected readonly hasMissing = computed(() => this.points().some((day) => !day.values));

  protected x(index: number) {
    return 32 + (index + 0.5) * this.step() - this.barWidth() / 2;
  }
  protected y(value: number) {
    return 154 - (value / this.maximum()) * 140;
  }
  protected dayLabel(day: ReturnType<DailyChart['points']>[number]) {
    return `${day.day}: ${day.values ? `${day.values.runs} runs, ${day.values.failed} technical failures` : 'Data unavailable'}`;
  }

  protected navigate(event: KeyboardEvent, index: number) {
    if (event.key === 'Escape') {
      this.active.set(null);

      return;
    }

    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) return;

    event.preventDefault();

    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? this.points().length - 1
          : Math.max(
              0,
              Math.min(
                this.points().length - 1,
                index + (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0),
              ),
            );

    this.focusIndex.set(next);
    this.active.set(next);

    const group = event.currentTarget as SVGGElement;

    group.parentElement?.querySelectorAll<SVGGElement>('[role="button"]')[next]?.focus();
  }
}
