import {
  LucideActivity,
  LucideArrowLeft,
  LucideBookOpen,
  LucideChevronRight,
  LucideCompass,
  LucideDynamicIcon,
  LucideListChecks,
  LucideListFilter,
  LucideRefreshCw,
  LucideSearch,
  LucideWorkflow,
  LucideIconInput,
} from '@lucide/angular';
import { AppButton } from '../../../shared/app-button';
import { ActionRow, ContentStack, Field, FilterBar, SectionHeading } from '../../../shared/layout';
import { Disclosure } from '../../../shared/disclosure';
import { Pagination } from '../../../shared/pagination';
import { KnowledgeEvidenceList } from './knowledge-evidence';
import { KnowledgeChangeCard } from './knowledge-change';
import { SegmentedControl } from '../../../shared/segmented-control';
import { KnowledgePatches } from './knowledge-patches';
import { Component, ElementRef, effect, inject, input, signal, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet, PercentPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SelectField } from '../../../shared/select-field';
import { WorkspaceService, Environment } from '../workspace.service';
import { HttpErrorResponse } from '@angular/common/http';

interface KnowledgeRecord {
  id: string;
  title: string;
  content: string;
  type: string;
  scopeOrigin: string;
  scopePath: string;
  confidence?: number;
  verificationStatus: string;
  lastVerifiedAt?: string;
  updatedAt: string;
  version: number;
  sourceRunId?: string;
  sourceEventIds?: string[];
}
interface KnowledgePatch {
  id: string;
  knowledgeId?: string;
  operation: string;
  status: string;
  reason: string;
  sourceRunId: string;
  sourceEventIds: string[];
  createdAt: string;
  proposal: { title: string; content: string };
  previous?: { content: string };
  latestVerification?: { result: string };
}

@Component({
  selector: 'app-environment-knowledge',
  imports: [
    AppButton,
    ActionRow,
    ContentStack,
    Field,
    FilterBar,
    SectionHeading,
    Disclosure,
    Pagination,
    KnowledgeEvidenceList,
    KnowledgeChangeCard,
    SegmentedControl,
    KnowledgePatches,
    FormsModule,
    DatePipe,
    PercentPipe,
    RouterLink,
    SelectField,
    NgTemplateOutlet,
    LucideDynamicIcon,
  ],
  template: `
    <app-content-stack [class.explorer]="mobile()" [gap]="mobile() ? 10 : 24">
      @if (!mobile()) {
        <app-section-heading
          title="Environment knowledge"
          description="Observations saved by previous runs. They may need checking as the site changes."
        />
      }
      <app-action-row>
        <button appButton [disabled]="copying()" (click)="copyKnowledge()">
          {{ copying() ? 'Copying…' : 'Copy knowledge base JSON' }}
        </button>
        @if (copyStatus()) {
          <span role="status">{{ copyStatus() }}</span>
        }
      </app-action-row>
      <app-filter-bar [class.environment-control]="mobile()">
        <app-field controlId="knowledge-environment" label="Environment"
          ><app-select-field
            ><select
              id="knowledge-environment"
              [ngModel]="environmentId()"
              (ngModelChange)="selectEnvironment($event)"
            >
              <option value="">Choose an environment</option>
              @for (environment of environments(); track environment.id) {
                <option [value]="environment.id">{{ environment.name }}</option>
              }
            </select></app-select-field
          ></app-field
        >
        @if (!mobile() && view() === 'knowledge') {
          <app-field controlId="knowledge-search" label="Search"
            ><input
              id="knowledge-search"
              [(ngModel)]="search"
              (keyup.enter)="load()"
              placeholder="Search knowledge"
              maxlength="500"
          /></app-field>
          <app-field controlId="knowledge-type" label="Type"
            ><app-select-field
              ><select id="knowledge-type" [(ngModel)]="type" (ngModelChange)="load()">
                <option value="">All types</option>
                <option value="navigation">Navigation</option>
                <option value="workflow">Workflow</option>
                <option value="precondition">Precondition</option>
                <option value="behavior">Behavior</option>
              </select></app-select-field
            ></app-field
          >
          <app-field controlId="knowledge-status" label="Status"
            ><app-select-field
              ><select id="knowledge-status" [(ngModel)]="status" (ngModelChange)="load()">
                <option value="">All statuses</option>
                <option value="unverified">Unverified</option>
                <option value="verified">Verified</option>
                <option value="retired">Retired</option>
                <option value="stale">Needs rechecking</option>
              </select></app-select-field
            ></app-field
          >
          <button appButton (click)="load()" [disabled]="busy() || !environmentId()">
            Refresh
          </button>
        }
      </app-filter-bar>
      @if (mobile() && environmentId()) {
        <p class="muted context">Observations saved by previous runs</p>
        <div class="knowledge-views" role="group" aria-label="Knowledge view">
          @for (item of views; track item.id) {
            <button
              type="button"
              [attr.aria-pressed]="view() === item.id"
              (click)="selectView(item.id)"
            >
              {{ item.label }}
            </button>
          }
        </div>
      } @else if (!mobile()) {
        <app-segmented-control
          label="Knowledge view"
          [items]="views"
          [selected]="view()"
          (changed)="selectView($event)"
        />
      }
      @if (mobile() && !environmentId()) {
        <p>Configure or select an environment to explore its knowledge.</p>
      }
      @if (mobile() && environmentId() && view() === 'knowledge') {
        <form class="search-bar" (ngSubmit)="load()">
          <div class="search-field">
            <svg [lucideIcon]="icons.search" [size]="17" aria-hidden="true"></svg>
            <input
              id="knowledge-search"
              name="search"
              aria-label="Search knowledge"
              [(ngModel)]="search"
              placeholder="Search"
              maxlength="500"
            />
          </div>
          <button
            type="button"
            class="toolbar-icon"
            [class.active]="type || status"
            [attr.aria-label]="type || status ? 'Knowledge filters active' : 'Knowledge filters'"
            (click)="openFilters()"
          >
            <svg [lucideIcon]="icons.filter" [size]="19" aria-hidden="true"></svg>
          </button>
          <button
            type="submit"
            class="toolbar-icon"
            aria-label="Refresh knowledge"
            [disabled]="busy()"
          >
            <svg [lucideIcon]="icons.refresh" [size]="18" aria-hidden="true"></svg>
          </button>
        </form>
      }
      @if (view() === 'knowledge') {
        @if (error()) {
          <p role="alert">{{ error() }}</p>
          @if (mobile()) {
            <button type="button" appButton (click)="load(false)">Retry</button>
          }
        }
        @if (busy()) {
          <p role="status">Loading knowledge…</p>
        }
        @for (record of records(); track record.id) {
          @if (mobile()) {
            <button type="button" class="observation" (click)="openRecord(record)">
              <span class="observation-copy">
                <ng-container
                  [ngTemplateOutlet]="labels"
                  [ngTemplateOutletContext]="{ $implicit: record }"
                />
                <strong>{{ record.title }}</strong>
                @if (record.content) {
                  <span class="preview">{{ record.content }}</span>
                }
                @if (record.confidence !== null && record.confidence !== undefined) {
                  <span class="muted">Confidence {{ record.confidence | percent }}</span>
                }
              </span>
              <svg
                [lucideIcon]="typeIcon(record.type)"
                [size]="18"
                class="type-icon"
                aria-hidden="true"
              ></svg>
              <svg [lucideIcon]="icons.chevron" [size]="16" aria-hidden="true"></svg>
            </button>
          } @else {
            <app-disclosure
              [title]="record.title"
              [subtitle]="
                record.type +
                ' · ' +
                record.verificationStatus +
                (record.confidence !== null && record.confidence !== undefined
                  ? ' · Confidence ' + (record.confidence | percent)
                  : '')
              "
            >
              <ng-container
                [ngTemplateOutlet]="recordContent"
                [ngTemplateOutletContext]="{ $implicit: record }"
              />
            </app-disclosure>
          }
        } @empty {
          @if (environmentId() && !busy() && !error()) {
            <p>
              {{
                type || status || appliedSearch()
                  ? 'No knowledge matches these filters.'
                  : offset > 0
                    ? 'No more observations.'
                    : 'No knowledge is available for this environment yet.'
              }}
            </p>
          }
        }
        @if (offset > 0 || records().length === 50 || (!mobile() && records().length)) {
          <app-pagination
            [hasPrevious]="offset > 0"
            [hasNext]="records().length === 50"
            [busy]="busy()"
            (changed)="page($event)"
          />
        }
      } @else if (environmentId()) {
        <app-knowledge-patches
          [workspaceId]="workspaceId()"
          [environmentId]="environmentId()"
          [environments]="environments()"
          [admin]="workspaces.admin()"
          [mobile]="mobile()"
        />
      }
      @if (workspaces.admin()) {
        <div class="clear-knowledge">
          <div>
            <h3>Clear workspace knowledge</h3>
            <p>Permanently delete facts, patches, and their history across all environments.</p>
          </div>
          <button appButton [disabled]="clearing()" (click)="clearKnowledge()">
            {{ clearing() ? 'Clearing knowledge…' : 'Clear knowledge base' }}
          </button>
          @if (clearError()) {
            <p role="alert">{{ clearError() }}</p>
          }
          @if (cleared()) {
            <p role="status">Workspace knowledge cleared.</p>
          }
        </div>
      }
    </app-content-stack>
    <ng-template #labels let-record>
      <span class="observation-labels">
        <span>{{ typeLabel(record.type) }}</span>
        <span [class.verified]="record.verificationStatus === 'verified'">{{
          statusLabel(record.verificationStatus)
        }}</span>
      </span>
    </ng-template>
    <ng-template #recordContent let-record>
      <div class="record-content" [class.detail-content]="mobile()">
        <p class="content">{{ record.content }}</p>
        <p class="muted">
          {{ record.scopeOrigin }}{{ record.scopePath }} · Version {{ record.version }} ·
          @if (record.updatedAt) {
            Updated {{ record.updatedAt | date: 'medium' }}
          }
        </p>
        <p>
          Last independently checked:
          {{ (record.lastVerifiedAt | date: 'medium') || 'Not yet checked' }}
        </p>
        @if (record.sourceRunId) {
          <a [routerLink]="['/runs', record.sourceRunId]">View source run and observations</a>
        }
        @if (record.sourceEventIds?.length) {
          <app-disclosure title="Source observation IDs">
            @for (id of record.sourceEventIds; track id) {
              <code>{{ id }}</code>
            }
          </app-disclosure>
          @if (!mobile()) {
            <app-action-row
              ><button appButton (click)="showSources(record.id)">
                Show source observations
              </button></app-action-row
            >
          }
        }
        <app-knowledge-evidence [sources]="sources()[record.id] || []" />
        @if (!mobile() || displayedPatches(record.id).length) {
          <h3>Changes and proposals</h3>
        }
        @for (patch of displayedPatches(record.id); track patch.id) {
          <app-knowledge-change [patch]="patch" sourceLabel="View evidence run">
            @if (patch.status === 'pending' && workspaces.admin()) {
              <app-action-row
                ><button
                  appButton
                  (click)="decide(patch.id, true)"
                  [disabled]="busy() || patch.latestVerification?.result !== 'confirmed'"
                >
                  Apply confirmed change</button
                ><button appButton (click)="decide(patch.id, false)" [disabled]="busy()">
                  Reject
                </button></app-action-row
              >
            }
          </app-knowledge-change>
        } @empty {
          @if (!mobile()) {
            <p>No recorded changes.</p>
          }
        }
      </div>
    </ng-template>
    @if (mobile()) {
      <dialog #filterDialog class="filter-sheet" aria-labelledby="knowledge-filters-title">
        <form (ngSubmit)="applyFilters()">
          <h2 id="knowledge-filters-title">Knowledge filters</h2>
          <label for="mobile-knowledge-type">Type</label>
          <app-select-field>
            <select id="mobile-knowledge-type" name="type" [(ngModel)]="draftType">
              @for (item of typeOptions; track item[0]) {
                <option [value]="item[0]">{{ item[1] }}</option>
              }
            </select>
          </app-select-field>
          <label for="mobile-knowledge-status">Status</label>
          <app-select-field>
            <select id="mobile-knowledge-status" name="status" [(ngModel)]="draftStatus">
              @for (item of statusOptions; track item[0]) {
                <option [value]="item[0]">{{ item[1] }}</option>
              }
            </select>
          </app-select-field>
          <app-action-row>
            <button appButton type="button" (click)="draftType = ''; draftStatus = ''">
              Clear filters
            </button>
            <button appButton type="submit">Apply filters</button>
            <button appButton type="button" (click)="filterDialog.close()">Cancel</button>
          </app-action-row>
        </form>
      </dialog>
      <dialog
        #observationDialog
        class="observation-detail"
        aria-labelledby="observation-title"
        (close)="activeRecord.set(null)"
      >
        @if (activeRecord(); as record) {
          <header>
            <button
              type="button"
              class="toolbar-icon"
              aria-label="Back to Knowledge"
              (click)="observationDialog.close()"
            >
              <svg [lucideIcon]="icons.back" [size]="20" aria-hidden="true"></svg>
            </button>
            <span>Observation</span>
          </header>
          <div class="detail-body">
            <p class="muted">{{ environmentName() }}</p>
            <ng-container
              [ngTemplateOutlet]="labels"
              [ngTemplateOutletContext]="{ $implicit: record }"
            />
            <h2 id="observation-title">{{ record.title }}</h2>
            @if (record.confidence !== null && record.confidence !== undefined) {
              <p class="muted">Confidence {{ record.confidence | percent }}</p>
            }
            @if (detailLoading()) {
              <p role="status">Loading observation evidence…</p>
            }
            @if (detailError() || error()) {
              <p role="alert">{{ detailError() || error() }}</p>
              @if (detailError()) {
                <button appButton type="button" (click)="loadRecord(record.id)">
                  Retry evidence
                </button>
              }
            }
            <ng-container
              [ngTemplateOutlet]="recordContent"
              [ngTemplateOutletContext]="{ $implicit: record }"
            />
          </div>
        }
      </dialog>
    }
  `,
  styleUrl: './environment-knowledge.css',
  styles: `
    p,
    h3 {
      margin: 0;
    }
    h3 {
      font-size: 16px;
    }
    p {
      line-height: 1.6;
    }
    .muted {
      color: var(--color-muted);
    }
    .clear-knowledge {
      display: grid;
      gap: 12px;
      justify-items: start;
      padding-top: 16px;
      border-top: 1px solid var(--color-border);
    }
    .clear-knowledge button,
    .clear-knowledge [role='alert'] {
      color: var(--color-error);
    }
    .content,
    code {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    a {
      color: var(--color-primary);
    }
    input {
      box-sizing: border-box;
      width: 100%;
      font: inherit;
      padding: 11px 14px;
      color: var(--color-text);
      background: var(--color-content);
      border: 1px solid var(--color-border);
      border-radius: 8px;
    }
  `,
})
export class EnvironmentKnowledge {
  readonly mobile = input(false);

  protected readonly activeRecord = signal<KnowledgeRecord | null>(null);
  protected readonly detailLoading = signal(false);
  protected readonly detailError = signal('');
  protected readonly detailPatches = signal<KnowledgePatch[] | null>(null);
  protected readonly appliedSearch = signal('');

  private readonly filters = viewChild<ElementRef<HTMLDialogElement>>('filterDialog');
  private readonly detail = viewChild<ElementRef<HTMLDialogElement>>('observationDialog');

  private detailVersion = 0;

  protected draftType = '';
  protected draftStatus = '';

  protected readonly typeOptions = [
    ['', 'All types'],
    ['navigation', 'Navigation'],
    ['workflow', 'Workflow'],
    ['precondition', 'Precondition'],
    ['behavior', 'Behavior'],
  ];
  protected readonly statusOptions = [
    ['', 'All statuses'],
    ['unverified', 'Unverified'],
    ['verified', 'Verified'],
    ['retired', 'Retired'],
    ['stale', 'Needs rechecking'],
  ];
  protected readonly icons = {
    back: LucideArrowLeft,
    chevron: LucideChevronRight,
    filter: LucideListFilter,
    refresh: LucideRefreshCw,
    search: LucideSearch,
  };

  protected environmentName() {
    return this.environments().find((item) => item.id === this.environmentId())?.name;
  }

  protected typeLabel(value: string) {
    return this.typeOptions.find(([id]) => id === value)?.[1] ?? value;
  }

  protected statusLabel(value: string) {
    return this.statusOptions.find(([id]) => id === value)?.[1] ?? value;
  }

  protected typeIcon(value: string) {
    const icons: Record<string, LucideIconInput> = {
      navigation: LucideCompass,
      workflow: LucideWorkflow,
      precondition: LucideListChecks,
      behavior: LucideActivity,
    };

    return icons[value] ?? LucideBookOpen;
  }

  protected openFilters() {
    this.draftType = this.type;
    this.draftStatus = this.status;

    this.filters()?.nativeElement.showModal();
  }

  protected applyFilters() {
    this.type = this.draftType;
    this.status = this.draftStatus;

    this.filters()?.nativeElement.close();

    void this.load();
  }

  protected openRecord(record: KnowledgeRecord) {
    this.activeRecord.set(record);
    this.detailPatches.set(null);

    this.detail()?.nativeElement.showModal();

    void this.loadRecord(record.id);
  }

  protected async loadRecord(id: string) {
    const version = ++this.detailVersion;
    const environment = this.environmentId();

    this.detailLoading.set(true);
    this.detailError.set('');

    try {
      const result = await this.workspaces.request<{
        record: KnowledgeRecord;
        patches: KnowledgePatch[];
        sources: { id: string; payload: { observation: string } }[];
      }>('GET', `/workspaces/${this.workspaceId()}/environments/${environment}/knowledge/${id}`);

      if (
        version !== this.detailVersion ||
        this.activeRecord()?.id !== id ||
        this.environmentId() !== environment
      )
        return;

      this.activeRecord.set(result.record ?? this.activeRecord());
      this.detailPatches.set(result.patches ?? []);
      this.sources.update((sources) => ({ ...sources, [id]: result.sources }));
    } catch {
      if (version === this.detailVersion)
        this.detailError.set('Could not load observation evidence.');
    } finally {
      if (version === this.detailVersion) this.detailLoading.set(false);
    }
  }

  protected displayedPatches(id: string) {
    const known = this.patchesFor(id);

    return this.mobile() && this.detailPatches()
      ? this.detailPatches()!.map((patch) => ({
          ...patch,
          latestVerification: known.find((item) => item.id === patch.id)?.latestVerification,
        }))
      : known;
  }

  protected readonly workspaces = inject(WorkspaceService);

  readonly environments = input.required<Environment[]>();
  readonly workspaceId = input.required<string>();

  protected readonly environmentId = signal('');
  protected readonly records = signal<KnowledgeRecord[]>([]);
  protected readonly patches = signal<KnowledgePatch[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly clearing = signal(false);
  protected readonly cleared = signal(false);
  protected readonly clearError = signal('');
  protected readonly copying = signal(false);
  protected readonly copyStatus = signal('');
  protected readonly view = signal<'knowledge' | 'patches'>('knowledge');
  protected readonly views = [
    { id: 'knowledge', label: 'Active knowledge' },
    { id: 'patches', label: 'Patches and checks' },
  ];

  protected selectView(view: string) {
    this.view.set(view as 'knowledge' | 'patches');
  }
  protected search = '';
  protected type = '';
  protected status = '';
  protected offset = 0;

  protected readonly sources = signal<
    Record<string, { id: string; payload: { observation: string } }[]>
  >({});

  private generation = 0;

  protected async showSources(id: string) {
    try {
      const detail = await this.workspaces.request<{
        sources: { id: string; payload: { observation: string } }[];
      }>(
        'GET',
        `/workspaces/${this.workspaceId()}/environments/${this.environmentId()}/knowledge/${id}`,
      );

      this.sources.update((sources) => ({ ...sources, [id]: detail.sources }));
    } catch {
      this.error.set('Could not load source observations.');
    }
  }

  constructor() {
    effect(() => {
      this.workspaceId();

      const environments = this.environments();
      const current = this.environmentId();

      if (!environments.some((environment) => environment.id === current))
        this.selectEnvironment(environments[0]?.id ?? '');
    });
  }

  protected selectEnvironment(id: string) {
    if (this.detail()?.nativeElement.open) this.detail()?.nativeElement.close();

    this.environmentId.set(id);

    this.offset = 0;

    void this.load();
  }

  protected patchesFor(id: string) {
    return this.patches().filter((patch) => patch.knowledgeId === id);
  }

  protected page(direction: number) {
    this.offset += direction * 50;
    void this.load(false);
  }

  protected async load(reset = true) {
    const generation = ++this.generation;
    const environment = this.environmentId();

    this.error.set('');
    this.records.set([]);
    this.patches.set([]);
    this.sources.set({});

    if (!environment) {
      this.busy.set(false);

      return;
    }

    if (reset) this.offset = 0;

    this.busy.set(true);

    const path = `/workspaces/${this.workspaceId()}/environments/${environment}`;
    const params = new URLSearchParams({ offset: String(this.offset) });

    this.appliedSearch.set(this.search.trim());

    if (this.appliedSearch()) params.set('search', this.appliedSearch());
    if (this.type) params.set('type', this.type);
    if (this.status) params.set('status', this.status);

    try {
      const [records, patches] = await Promise.all([
        this.workspaces.request<KnowledgeRecord[]>('GET', `${path}/knowledge?${params}`),
        this.workspaces.request<KnowledgePatch[]>('GET', `${path}/knowledge-patches`),
      ]);

      if (generation !== this.generation) return;

      this.records.set(records);
      this.patches.set(patches);
    } catch {
      if (generation === this.generation)
        this.error.set('Could not load environment knowledge. Try again.');
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }

  protected async decide(id: string, accept: boolean) {
    this.busy.set(true);

    try {
      await this.workspaces.request(
        'PATCH',
        `/workspaces/${this.workspaceId()}/environments/${this.environmentId()}/knowledge-patches/${id}`,
        { accept },
      );

      await this.load(false);

      if (this.activeRecord()) await this.loadRecord(this.activeRecord()!.id);
    } catch {
      this.error.set('Could not apply this change. Refresh to check its current version.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async copyKnowledge() {
    const clipboard = navigator.clipboard;
    if (!clipboard) {
      this.copyStatus.set('Clipboard access is unavailable in this browser.');
      return;
    }

    this.copying.set(true);
    this.copyStatus.set('');
    try {
      const json = this.workspaces
        .request<unknown>('GET', `/workspaces/${this.workspaceId()}/knowledge`)
        .then((snapshot) => JSON.stringify(snapshot, null, 2));

      if (typeof ClipboardItem === 'function' && typeof clipboard.write === 'function') {
        // Start the clipboard write during the click, before the export request finishes.
        const content = json.then((text) => new Blob([text], { type: 'text/plain' }));
        await Promise.all([content, clipboard.write([new ClipboardItem({ 'text/plain': content })])]);
      } else {
        await clipboard.writeText(await json);
      }

      this.copyStatus.set('Knowledge base JSON copied.');
    } catch (error) {
      this.copyStatus.set(
        error instanceof HttpErrorResponse
          ? 'Could not load the knowledge base. Try again.'
          : 'Could not copy the JSON. Check your browser’s clipboard permissions.',
      );
    } finally {
      this.copying.set(false);
    }
  }

  protected async clearKnowledge() {
    if (
      this.clearing() ||
      !confirm('Permanently clear all facts, patches, and knowledge history for this workspace?')
    ) {
      return;
    }

    this.clearing.set(true);
    this.cleared.set(false);
    this.clearError.set('');
    try {
      await this.workspaces.request('DELETE', `/workspaces/${this.workspaceId()}/knowledge`);
      this.view.set('knowledge');
      await this.load();
      this.cleared.set(true);
    } catch (error) {
      this.clearError.set(
        error instanceof HttpErrorResponse
          ? (error.error?.error?.message ?? 'Could not clear workspace knowledge.')
          : 'Could not clear workspace knowledge.',
      );
    } finally {
      this.clearing.set(false);
    }
  }
}
