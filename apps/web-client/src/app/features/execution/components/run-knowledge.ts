import { KnowledgeVerificationCard } from '../../workspace/components/knowledge-verification';
import { KnowledgeVerification as Verification } from '../../workspace/knowledge.models';
import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { WorkspaceService } from '../../workspace/workspace.service';

interface PatchUsage {
  id: string;
  snapshot: {
    id: string;
    scopePath: string;
    operation?: string;
    proposal: { title: string; content: string };
  };
}
interface KnowledgeUsage {
  id: string;
  version: number;
  createdAt: string;
  snapshot: {
    title: string;
    content: string;
    verificationStatus: string;
    type?: string;
    confidence?: number;
    stale: boolean;
    referenceOnly?: boolean;
  };
}

@Component({
  selector: 'app-run-knowledge',
  imports: [DatePipe, NgTemplateOutlet, PercentPipe, KnowledgeVerificationCard],
  template: `
    @if (flat()) {
      <div class="flat-context"><ng-container [ngTemplateOutlet]="content" /></div>
    } @else {
      <details class="context" (toggle)="open($event)">
        <summary>Knowledge, candidate patches and patch checks</summary>
        <ng-container [ngTemplateOutlet]="content" />
      </details>
    }
    <ng-template #content>
      @if (busy()) {
        <p role="status">Loading execution context…</p>
      }
      @if (error()) {
        <p role="alert">{{ error() }} <button type="button" (click)="load()">Retry</button></p>
      }
      @if (loaded()) {
        <section>
          <h3>Knowledge supplied{{ flat() ? ' (' + items().length + ')' : '' }}</h3>
          @for (item of items(); track item.id) {
            <details>
              <summary>
                {{ item.snapshot.title }}
                <small [class.record-meta]="flat()">
                  @if (flat() && item.snapshot.type) {
                    {{ item.snapshot.type }} ·
                  }
                  Version {{ item.version }}
                  @if (flat()) {
                    · {{ item.snapshot.verificationStatus }}
                  }
                </small>
              </summary>
              <p>{{ item.snapshot.content }}</p>
              <small
                >{{
                  item.snapshot.referenceOnly
                    ? 'Reference from another environment or origin · '
                    : ''
                }}{{ item.snapshot.verificationStatus
                }}{{ item.snapshot.stale ? ' · May be outdated' : '' }} · Retrieved
                {{ item.createdAt | date: 'medium' }}
                @if (flat() && item.snapshot.confidence !== null) {
                  · Confidence {{ item.snapshot.confidence | percent }}
                }
              </small>
            </details>
          } @empty {
            <p class="empty">No stored knowledge was supplied.</p>
          }
        </section>
        <section>
          <h3>Candidate patches supplied{{ flat() ? ' (' + patches().length + ')' : '' }}</h3>
          @for (patch of patches(); track patch.id) {
            <details>
              <summary>
                {{ patch.snapshot.proposal.title }}
                <small [class.record-meta]="flat()">
                  @if (flat()) {
                    Candidate ·
                  }
                  {{ patch.snapshot.scopePath }}
                  @if (flat() && patch.snapshot.operation) {
                    · {{ patch.snapshot.operation }}
                  }
                </small>
              </summary>
              <p>{{ patch.snapshot.proposal.content }}</p>
              @if (flat() && patch.snapshot.id) {
                <small>Patch ID · {{ patch.snapshot.id }}</small>
              }
            </details>
          } @empty {
            <p class="empty">No candidate patches were supplied.</p>
          }
        </section>
        <section>
          <h3>Patch checks{{ flat() ? ' (' + verifications().length + ')' : '' }}</h3>
          @for (check of verifications(); track check.id) {
            <app-knowledge-verification [verification]="check" [showPatchId]="true" />
          } @empty {
            <p class="empty">No patch checks were reported.</p>
          }
        </section>
      }
    </ng-template>
  `,
  styles: `
    :host {
      display: block;
      padding: 0 14px;
      font-size: 13px;
      overflow-wrap: anywhere;
    }
    summary {
      cursor: pointer;
      min-height: 44px;
      padding-block: 12px;
    }
    section {
      border-top: 1px solid var(--color-border);
      padding: 12px 0;
    }
    h3 {
      margin: 0;
      font-size: 13px;
    }
    p {
      white-space: pre-wrap;
      line-height: 1.6;
      margin: 0 0 8px;
    }
    .flat-context section:first-child {
      border-top: 0;
    }
    .flat-context section {
      padding-block: 10px;
    }
    .flat-context details + details {
      border-top: 1px solid var(--color-border);
    }
    .record-meta {
      display: block;
      margin-top: 4px;
    }
    .empty {
      margin: 4px 0 0;
    }
    small,
    .empty {
      color: var(--color-muted);
    }
    button {
      font: inherit;
      color: var(--color-text);
      border: 1px solid var(--color-border);
      border-radius: 6px;
      background: var(--color-surface);
      padding: 8px;
      cursor: pointer;
    }
  `,
})
export class RunKnowledge {
  readonly flat = input(false);
  readonly visible = input(false);
  readonly workspaceId = input.required<string>();
  readonly runId = input.required<string>();

  private readonly workspaces = inject(WorkspaceService);

  protected readonly items = signal<KnowledgeUsage[]>([]);
  protected readonly patches = signal<PatchUsage[]>([]);
  protected readonly verifications = signal<Verification[]>([]);
  protected readonly busy = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');

  constructor() {
    effect(() => {
      if (this.flat() && this.visible()) {
        untracked(() => {
          if (!this.loaded() && !this.busy()) void this.load();
        });
      }
    });
  }

  protected open(event: Event) {
    if ((event.target as HTMLDetailsElement).open && !this.busy() && !this.loaded()) {
      void this.load();
    }
  }

  protected async load() {
    this.busy.set(true);
    this.error.set('');

    try {
      const path = `/workspaces/${this.workspaceId()}/runs/${this.runId()}`;
      const [knowledge, patches] = await Promise.all([
        this.workspaces.request<KnowledgeUsage[]>('GET', `${path}/knowledge`),
        this.workspaces.request<{ patches: PatchUsage[]; verifications: Verification[] }>(
          'GET',
          `${path}/knowledge-patches`,
        ),
      ]);

      this.items.set(knowledge);
      this.patches.set(patches.patches);
      this.verifications.set(patches.verifications);
      this.loaded.set(true);
    } catch {
      this.error.set('Could not load execution context.');
    } finally {
      this.busy.set(false);
    }
  }
}
