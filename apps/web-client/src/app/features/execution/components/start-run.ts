import { WorkerAvailability } from '../execution.models';
import { SelectField } from '../../../shared/select-field';
import {
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { WorkspaceService, Environment } from '../../workspace/workspace.service';
import { Router } from '@angular/router';

declare const API_BASE_URL: string;

@Component({
  selector: 'app-start-run',
  imports: [SelectField, FormsModule],
  host: {
    '(window:resize)': 'fitViewport()',
    '(click)': 'dismissOnBackdrop($event)',
  },
  template: `
    <button class="open-panel" type="button" aria-haspopup="dialog" (click)="open()">
      New run
    </button>
    <dialog #dialog aria-labelledby="new-run-title" (cancel)="cancel($event)">
      <header>
        <h2 id="new-run-title">New run</h2>
        <button type="button" class="dismiss" [disabled]="busy()" (click)="close()">Cancel</button>
      </header>
      <form (ngSubmit)="start()">
        <div class="form-fields">
          <label
            >Test goal<textarea
              name="prompt"
              [(ngModel)]="prompt"
              required
              maxlength="4000"
              rows="3"
              placeholder="Describe what Relay should check"
              [readOnly]="busy()"
            ></textarea>
          </label>
          <label
            >Environment<app-select-field
              ><select
                name="environment"
                [(ngModel)]="environmentId"
                [disabled]="busy() || loadingEnvironments()"
                required
              >
                <option value="" disabled>Choose an environment</option>
                @for (environment of environments(); track environment.id) {
                  <option [value]="environment.id">{{ environment.name }}</option>
                }
              </select></app-select-field
            ></label
          >
          @if (selectedTarget(); as target) {
            <p class="form-hint">{{ target }}</p>
          }
          @if (capacity(); as worker) {
            <p class="form-hint">
              {{
                worker.admissionSlots === 0 ||
                worker.state === 'paused' ||
                worker.state === 'no-consumers'
                  ? 'This run will wait in the queue.'
                  : worker.state === 'unknown'
                    ? 'Worker connection status is unavailable.'
                    : 'Scheduler slots are available. Runs still enter the queue.'
              }}
            </p>
          }
          @if (!loadingEnvironments() && !environments().length && !error()) {
            <p class="form-hint">Configure an environment in Workspace Settings first.</p>
          }
          @if (error()) {
            <p role="alert">{{ error() }}</p>
          }
        </div>
        <button
          type="submit"
          [disabled]="busy() || loadingEnvironments() || !prompt.trim() || !selectedTarget()"
        >
          {{ busy() ? 'Queuing…' : 'Start test' }}
        </button>
      </form>
    </dialog>
  `,
  styles: `
    :host {
      display: block;
    }
    .form-fields,
    label {
      min-width: 0;
      display: grid;
    }
    .form-fields {
      gap: 14px;
    }
    label {
      gap: 8px;
      font-size: 12px;
    }
    input,
    textarea {
      font: inherit;
      color: var(--color-text);
      background: var(--color-content);
      border: 1px solid var(--color-border);
      border-radius: 6px;
      padding: 10px;
    }
    button {
      cursor: pointer;
      border: 0;
      border-radius: 6px;
      padding: 10px;
      background: var(--color-primary);
      color: var(--color-on-primary);
    }
    p {
      color: var(--color-error);
      font-size: 12px;
    }
    .open-panel {
      min-height: 44px;
      padding-inline: var(--space-small);
    }
    dialog {
      position: fixed;
      inset: 0 0 0 auto;
      margin: 0;
      box-sizing: border-box;
      width: min(440px, 100%);
      height: 100dvh;
      max-height: 100dvh;
      max-width: 100%;
      padding: 0;
      border: 0;
      border-inline-start: 1px solid var(--color-border);
      background: var(--color-background);
      color: var(--color-text);
      overflow: hidden;
    }
    dialog[open] {
      display: flex;
      flex-direction: column;
    }
    dialog::backdrop {
      background: rgb(0 0 0 / 55%);
    }
    dialog header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: var(--space-small) var(--space-medium);
      border-bottom: 1px solid var(--color-border);
    }
    dialog h2 {
      font-size: 1.125rem;
      margin: 0;
    }
    .dismiss {
      color: var(--color-muted);
      background: transparent;
    }
    dialog form {
      display: flex;
      flex-direction: column;
      min-height: 0;
      min-width: 0;
      gap: var(--space-small);
      padding: var(--space-medium);
      flex: 1;
      margin: 0;
      border: 0;
      background: transparent;
    }
    dialog .form-fields {
      flex: 1;
      align-content: start;
      padding: 2px;
      margin: -2px;
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    dialog button[type='submit'] {
      flex-shrink: 0;
    }
    dialog textarea,
    dialog select {
      font-size: 1rem;
      min-width: 0;
    }
    dialog button {
      min-height: 44px;
    }
    .form-hint {
      color: var(--color-muted);
      overflow-wrap: anywhere;
      margin: 0;
    }
    @media (max-width: 700px) {
      dialog {
        inset: auto 0 var(--run-form-bottom, 0px);
        width: 100%;
        height: auto;
        max-height: min(90dvh, var(--run-form-height, 90dvh));
        border: 1px solid var(--color-border);
        border-radius: 12px 12px 0 0;
      }
      dialog header {
        padding: 8px 16px;
      }
      dialog form {
        padding: 16px 16px max(16px, env(safe-area-inset-bottom));
      }
    }
  `,
})
export class StartRun {
  readonly capacity = input<WorkerAvailability | null>(null);

  protected readonly loadingEnvironments = signal(false);

  private readonly dialog = viewChild('dialog', { read: ElementRef<HTMLDialogElement> });
  private readonly workspaces = inject(WorkspaceService);
  private loadedWorkspaceId?: string;
  private environmentLoad = 0;

  protected readonly environments = signal<Environment[]>([]);

  protected environmentId = '';

  constructor() {
    const viewport = globalThis.visualViewport;

    viewport?.addEventListener('resize', this.fitViewport);
    viewport?.addEventListener('scroll', this.fitViewport);

    inject(DestroyRef).onDestroy(() => {
      viewport?.removeEventListener('resize', this.fitViewport);
      viewport?.removeEventListener('scroll', this.fitViewport);
    });
  }

  private async loadEnvironments() {
    const workspaceId = this.workspaces.active()?.id;
    const load = ++this.environmentLoad;
    if (workspaceId !== this.loadedWorkspaceId) {
      this.environments.set([]);
      this.environmentId = '';
    }

    this.error.set('');
    this.loadingEnvironments.set(true);

    try {
      const environments = workspaceId
        ? (await this.workspaces.environments()).filter((item) => item.baseUrl)
        : [];
      if (load !== this.environmentLoad || workspaceId !== this.workspaces.active()?.id) return;

      this.loadedWorkspaceId = workspaceId;
      this.environments.set(environments);

      if (!environments.some((item) => item.id === this.environmentId))
        this.environmentId = environments.length === 1 ? environments[0].id : '';
    } catch {
      if (load !== this.environmentLoad) return;
      this.environments.set([]);
      this.environmentId = '';
      this.error.set('Could not load environments. Reopen New run to try again.');
    } finally {
      if (load === this.environmentLoad) this.loadingEnvironments.set(false);
    }
  }
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  readonly created = output<void>();

  protected prompt = '';

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected selectedTarget() {
    return this.environments().find((item) => item.id === this.environmentId)?.baseUrl;
  }

  protected readonly fitViewport = () => {
    const viewport = globalThis.visualViewport;
    const dialog = this.dialog()?.nativeElement;

    if (!viewport || !dialog?.open) return;

    const bottom = Math.max(0, globalThis.innerHeight - viewport.height - viewport.offsetTop);

    dialog.style.setProperty('--run-form-height', `${viewport.height}px`);
    dialog.style.setProperty('--run-form-bottom', `${bottom}px`);
  };

  protected open() {
    this.dialog()?.nativeElement.showModal();
    void this.loadEnvironments();

    this.fitViewport();
  }

  protected cancel(event: Event) {
    if (this.busy()) event.preventDefault();
  }

  protected dismissOnBackdrop(event: MouseEvent) {
    if (!this.busy() && event.target === this.dialog()?.nativeElement) this.close();
  }

  protected close() {
    const dialog = this.dialog()?.nativeElement;

    if (dialog?.open) dialog.close();
  }

  protected async start() {
    const workspaceId = this.workspaces.active()?.id;
    const targetUrl = this.selectedTarget();

    if (
      this.busy() ||
      this.loadingEnvironments() ||
      !this.prompt.trim() ||
      !targetUrl ||
      !workspaceId ||
      workspaceId !== this.loadedWorkspaceId
    )
      return;

    this.busy.set(true);
    this.error.set('');

    try {
      const run = await firstValueFrom(
        this.http.post<{ id: string }>(
          `${API_BASE_URL}/runs/agent`,
          {
            prompt: this.prompt,
            workspaceId,
            environmentId: this.environmentId,
            targetUrl,
          },
          { withCredentials: true },
        ),
      );

      this.close();

      this.created.emit();

      await this.router.navigate(['/workers', run.id]);
    } catch (error) {
      this.error.set(
        error instanceof HttpErrorResponse && [400, 404, 422].includes(error.status)
          ? 'Could not use that target. Reopen New run to refresh the environments.'
          : 'Could not start the test. Try again.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
