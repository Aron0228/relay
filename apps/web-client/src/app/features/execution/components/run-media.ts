import {
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
  ElementRef,
} from '@angular/core';
import { LucideDynamicIcon, LucideMonitor, LucideMaximize } from '@lucide/angular';
import { ExecutionService } from '../execution.service';
import { Run } from '../execution.models';

@Component({
  selector: 'app-run-media',
  imports: [LucideDynamicIcon],
  template: `
    <div
      #viewport
      class="media"
      [class.embedded]="embedded()"
      [class.no-recording]="
        compactEmpty() &&
        run().status !== 'running' &&
        run().status !== 'queued' &&
        !run().videoFile
      "
    >
      @if (run().status === 'running') {
        <img
          [src]="url()"
          [hidden]="loading() || failed()"
          alt="Live browser session"
          (load)="loading.set(false)"
          (error)="failed.set(true)"
        />
        @if (!loading() && !failed()) {
          <span class="live">Live</span>
          @if (embedded() && fullscreenSupported) {
            <button
              type="button"
              class="fullscreen"
              aria-label="Fullscreen browser session"
              (click)="fullscreen()"
            >
              <svg [lucideIcon]="maximize" [size]="18" aria-hidden="true"></svg>
            </button>
          }
        }
      } @else if (run().videoFile) {
        <video
          #video
          controls
          playsinline
          preload="auto"
          crossorigin="use-credentials"
          [src]="url()"
          [hidden]="!metadataReady() || failed()"
          (loadedmetadata)="metadataReady.set(true)"
          (loadeddata)="loading.set(false)"
          (error)="failed.set(true)"
        >
          Your browser does not support this recording.
        </video>
      }
      @if (placeholder(); as message) {
        <div
          class="placeholder"
          [class.on-video]="metadataReady() && !failed() && run().status !== 'running'"
          [class.compact]="failed() || (!run().videoFile && run().status !== 'running')"
          role="status"
        >
          <svg [lucideIcon]="monitor" [size]="28" aria-hidden="true"></svg>
          <span>{{ message }}</span>
          @if (failed()) {
            <button type="button" class="media-retry" (click)="retry()">Retry</button>
          }
        </div>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }
    .media {
      position: relative;
      background: #08090b;
      overflow: hidden;
      border: 1px solid var(--color-border);
      border-radius: 12px;
    }
    .media.embedded {
      border: 0;
      border-radius: 0;
    }
    img,
    video {
      display: block;
      width: 100%;
      height: auto;
      object-fit: contain;
    }
    [hidden] {
      display: none;
    }
    .placeholder {
      aspect-ratio: 16/9;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: column;
      gap: 12px;
      padding: 12px;
      text-align: center;
      color: var(--color-muted);
      font-size: 13px;
    }
    video {
      background: #08090b;
    }
    .placeholder.on-video {
      position: absolute;
      inset: 0 0 42px;
      pointer-events: none;
      aspect-ratio: auto;
    }
    .placeholder.compact {
      aspect-ratio: auto;
      min-height: 132px;
    }
    .no-recording {
      background: transparent;
    }
    .no-recording .placeholder {
      align-items: flex-start;
      text-align: start;
      min-height: 0;
    }
    .no-recording svg {
      display: none;
    }
    .media:fullscreen {
      display: grid;
      place-items: center;
      background: #08090b;
    }
    .media:fullscreen img {
      width: 100%;
      height: 100%;
    }
    .fullscreen {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 44px;
      height: 44px;
      display: grid;
      place-items: center;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: var(--color-content);
      color: var(--color-text);
      cursor: pointer;
    }
    .media-retry {
      min-height: 44px;
      padding: 0 12px;
      background: transparent;
      color: var(--color-primary);
      border: 0;
      cursor: pointer;
    }
    .live {
      position: absolute;
      left: 12px;
      top: 12px;
      background: var(--color-selected);
      color: var(--color-primary-hover);
      border-radius: 5px;
      padding: 4px 8px;
      font-size: 11px;
    }
  `,
})
export class RunMedia {
  readonly run = input.required<Run>();
  readonly embedded = input(false);
  readonly compactEmpty = input(false);

  private readonly api = inject(ExecutionService);
  private readonly retryCount = signal(0);

  protected readonly url = computed(() => {
    const source = this.api.media(this.run().id, this.run().status === 'running');
    return this.retryCount() ? `${source}?retry=${this.retryCount()}` : source;
  });
  protected readonly failed = signal(false);
  protected readonly loading = signal(true);
  protected readonly metadataReady = signal(false);

  private readonly viewport = viewChild<ElementRef<HTMLElement>>('viewport');

  protected readonly fullscreenSupported = document.fullscreenEnabled === true;
  protected readonly maximize = LucideMaximize;

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');

  protected retry() {
    this.retryCount.update((count) => count + 1);
  }

  protected fullscreen() {
    const element = this.viewport()?.nativeElement;

    if (!element) return;

    if (document.fullscreenElement === element) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void element.requestFullscreen().catch(() => undefined);
    }
  }

  pause() {
    this.video()?.nativeElement.pause();
  }

  protected readonly monitor = LucideMonitor;
  protected readonly placeholder = computed(() => {
    const run = this.run();

    if (run.status === 'running') {
      if (this.failed()) return 'Live preview unavailable';

      return this.loading() ? 'Connecting to browser…' : '';
    }
    if (run.videoFile) {
      if (this.failed()) return 'Could not play this recording.';

      return this.loading()
        ? this.metadataReady()
          ? 'Waiting for recording frames…'
          : 'Loading recording…'
        : '';
    }

    return run.status === 'queued' ? 'Waiting for a worker' : 'No recording available';
  });

  constructor() {
    effect(() => {
      this.url();

      this.failed.set(false);
      this.loading.set(true);
      this.metadataReady.set(false);
    });
  }
}
