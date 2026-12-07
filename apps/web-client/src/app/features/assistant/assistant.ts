import {
  Component,
  Injector,
  afterNextRender,
  DestroyRef,
  ElementRef,
  TemplateRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import {
  LucideDynamicIcon,
  LucideSparkle,
  LucideArrowDown,
  LucideX,
  LucideRotateCcwClock,
  LucidePlus,
} from '@lucide/angular';
import { IconButton } from '../../shared/icon-button';
import { AppButton } from '../../shared/app-button';
import { WorkspaceService } from '../workspace/workspace.service';
import { AssistantApi } from './assistant.service';
import { AssistantMessage, Conversation } from './assistant.models';
import { AssistantMessageCard } from './assistant-message';
import { AssistantComposer } from './assistant-composer';
import { AssistantSidebar, ConversationAction } from './assistant-sidebar';

@Component({
  selector: 'app-assistant',
  imports: [
    FormsModule,
    LucideDynamicIcon,
    IconButton,
    AppButton,
    AssistantSidebar,
    AssistantMessageCard,
    AssistantComposer,
  ],
  template: ` <ng-template #mobileActions>
      <div class="mobile-actions">
        @if (!mobileHistory()) {
          <button
            appIconButton
            type="button"
            class="mobile-action"
            #mobileHistoryButton
            aria-label="Conversation history"
            (click)="showMobileHistory()"
          >
            <svg [lucideIcon]="icons.history" [size]="20" aria-hidden="true"></svg>
          </button>
          <button
            appIconButton
            type="button"
            class="mobile-action"
            aria-label="New conversation"
            [disabled]="creating() || !selected()"
            (click)="startNew()"
          >
            <svg [lucideIcon]="icons.plus" [size]="21" aria-hidden="true"></svg>
          </button>
        }
      </div>
    </ng-template>
    @if (mobileHistory()) {
      <app-assistant-sidebar
        mobile
        class="mobile-history"
        [conversations]="conversations()"
        [selected]="selected()"
        [loading]="listLoading()"
        [error]="listError()"
        [switchingDisabled]="creating()"
        (retried)="retryHistory()"
        (opened)="open($event)"
        (action)="manage($event)"
        (dismissed)="closeMobileHistory()"
      />
    }
    <div
      [hidden]="mobileHistory()"
      class="chat-shell"
      tabindex="-1"
      role="region"
      aria-label="Assistant chat"
    >
      <main class="chat-main">
        @if (!phone()) {
          <header class="chat-header">
            <h1 class="conversation-name">{{ title() }}</h1>
            <div class="header-actions">
              <button
                #historyToggle
                appIconButton
                type="button"
                aria-label="Conversation history"
                aria-controls="conversation-history"
                aria-haspopup="dialog"
                [attr.aria-expanded]="historyOpen()"
                (click)="showHistory()"
              >
                <svg [lucideIcon]="icons.history" [size]="20" aria-hidden="true"></svg>
              </button>
              <button
                appIconButton
                type="button"
                aria-label="New conversation"
                aria-keyshortcuts="Control+K Meta+K"
                [disabled]="creating() || !selected()"
                (click)="startNew()"
              >
                <svg [lucideIcon]="icons.plus" [size]="21" aria-hidden="true"></svg>
              </button>
            </div>
          </header>
        }
        @if (error()) {
          <div class="error-banner" role="alert">
            <span>{{ error() }}</span
            ><button appIconButton type="button" aria-label="Dismiss error" (click)="error.set('')">
              <svg [lucideIcon]="icons.close" [size]="15" aria-hidden="true"></svg>
            </button>
          </div>
        }
        @if (reconnecting()) {
          <p class="connection-notice" role="status">Live connection interrupted. Reconnecting…</p>
        }
        <section
          #history
          class="message-history"
          aria-label="Conversation messages"
          (scroll)="scrolled()"
        >
          <div class="message-column">
            @if (loading()) {
              <p class="loading" role="status">Loading conversation…</p>
            } @else if (!messages().length) {
              <div class="empty-chat">
                <svg [lucideIcon]="icons.sparkle" [size]="26" aria-hidden="true"></svg>
                <h2>What would you like to check?</h2>
                <p>Explore your runs, results, and environment knowledge.</p>
                <div class="suggestions">
                  @for (item of suggestions; track item.title) {
                    <button type="button" (click)="suggest(item.prompt)">
                      <strong>{{ item.title }}</strong
                      ><span>{{ item.description }}</span>
                    </button>
                  }
                </div>
              </div>
            } @else {
              @for (message of messages(); track message.id) {
                <app-assistant-message
                  [message]="message"
                  [canRetry]="message.id === messages().at(-1)?.id && !busy()"
                  (retried)="retry(message)"
                />
              }
            }
          </div>
        </section>
        <div class="composer-dock">
          <div class="composer-column">
            @if (!pinned() && messages().length) {
              <button class="jump" type="button" (click)="jumpToLatest()">
                <svg [lucideIcon]="icons.down" [size]="14" aria-hidden="true"></svg>Jump to latest
              </button>
            }
            @if (otherResponse()) {
              <p class="other-response">
                An answer is running in another conversation.
                <button type="button" (click)="open(activeRequest()!.id)">View it</button>
              </p>
            }
            <app-assistant-composer
              [(value)]="draft"
              [busy]="busy()"
              [stopping]="stopping()"
              [disabled]="loading() || otherResponse() || stopping() || creating()"
              [multilineEnter]="phone()"
              (submitted)="send($event)"
              (stopped)="stop()"
            />
          </div>
        </div>
      </main>
    </div>
    @if (!phone()) {
      <dialog
        #historyPanel
        id="conversation-history"
        class="history-panel"
        aria-labelledby="conversation-history-title"
        (cancel)="$event.preventDefault(); closeHistory()"
      >
        <header class="history-header">
          <h2 id="conversation-history-title">Conversations</h2>
          <button
            appIconButton
            type="button"
            aria-label="Close conversation history"
            (click)="closeHistory()"
            autofocus
          >
            <svg [lucideIcon]="icons.close" [size]="20" aria-hidden="true"></svg>
          </button>
        </header>
        <app-assistant-sidebar
          [conversations]="conversations()"
          [selected]="selected()"
          [loading]="listLoading()"
          [error]="listError()"
          [switchingDisabled]="creating()"
          (retried)="retryHistory()"
          (opened)="open($event)"
          (action)="manage($event)"
        />
      </dialog>
    }
    <dialog
      #manager
      class="management-dialog"
      aria-labelledby="conversation-dialog-title"
      (cancel)="management.set(null)"
    >
      @if (management(); as action) {
        <form (ngSubmit)="confirmManagement()">
          <h2 id="conversation-dialog-title">
            {{ action.kind === 'rename' ? 'Rename conversation' : 'Delete conversation?' }}
          </h2>
          @if (action.kind === 'rename') {
            <label for="conversation-title">Title</label
            ><input
              id="conversation-title"
              name="title"
              maxlength="160"
              [(ngModel)]="renameTitle"
              required
              autofocus
            />
          } @else {
            <p>
              This conversation will be removed from your history. Any active response will be
              stopped.
            </p>
          }
          @if (managementError()) {
            <p class="dialog-error" role="alert">{{ managementError() }}</p>
          }
          <footer>
            <button
              appButton
              type="button"
              [disabled]="managementBusy()"
              (click)="closeManagement()"
            >
              Cancel</button
            ><button
              appButton
              [class.danger]="action.kind === 'delete'"
              type="submit"
              [disabled]="managementBusy() || (action.kind === 'rename' && !renameTitle.trim())"
            >
              {{
                managementBusy()
                  ? 'Saving…'
                  : action.kind === 'rename'
                    ? 'Save'
                    : 'Delete conversation'
              }}
            </button>
          </footer>
        </form>
      }
    </dialog>`,
  styleUrl: './assistant.css',
  host: {
    '(window:resize)': 'resized()',
    '(click)': 'dismissOnBackdrop($event)',
    '(keydown)': 'shortcut($event)',
  },
})
export class AssistantPage {
  private readonly api = inject(AssistantApi);
  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly mobileHistoryButton = viewChild('mobileHistoryButton', {
    read: ElementRef<HTMLButtonElement>,
  });
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly params = toSignal(this.route.queryParamMap);

  protected readonly phone = signal(globalThis.innerWidth <= 700);
  protected readonly mobileHistory = computed(
    () => this.phone() && this.params()?.get('view') === 'conversations',
  );

  readonly mobileHeaderActions = viewChild<TemplateRef<unknown>>('mobileActions');
  readonly mobileHeaderTitle = computed(() => (this.mobileHistory() ? 'Conversations' : null));
  readonly mobileHeaderBackLabel = 'Back to Assistant';

  readonly mobileHeaderBack = () => this.closeMobileHistory();

  protected readonly listLoading = signal(false);
  protected readonly listError = signal('');
  protected readonly creating = signal(false);
  protected readonly conversations = signal<Conversation[]>([]);
  protected readonly messages = signal<AssistantMessage[]>([]);
  protected readonly selected = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly loading = signal(false);
  protected readonly stopping = signal(false);
  protected readonly reconnecting = signal(false);
  protected readonly pinned = signal(true);
  protected readonly historyOpen = signal(false);
  protected readonly management = signal<ConversationAction | null>(null);
  protected readonly managementBusy = signal(false);
  protected readonly managementError = signal('');

  protected renameTitle = '';
  protected draft = '';

  protected readonly activeRequest = signal<{
    workspaceId: string;
    id: string;
    content: string;
    requestId: string;
  } | null>(null);

  protected readonly title = computed(
    () => this.conversations().find((item) => item.id === this.selected())?.title ?? 'Assistant',
  );
  protected readonly busy = computed(
    () =>
      this.messages().some(
        (message) => message.role === 'assistant' && message.status === 'pending',
      ) || !!(this.activeRequest() && this.activeRequest()?.id === this.selected()),
  );
  protected readonly otherResponse = computed(
    () => !!this.activeRequest() && this.activeRequest()?.id !== this.selected(),
  );
  protected readonly icons = {
    sparkle: LucideSparkle,
    down: LucideArrowDown,
    close: LucideX,
    history: LucideRotateCcwClock,
    plus: LucidePlus,
  };
  protected readonly suggestions = [
    {
      title: 'Review a failed run',
      description: 'Understand what the evidence shows',
      prompt: 'Review recent failed runs and explain what their saved evidence shows.',
    },
    {
      title: 'Compare recent results',
      description: 'Look for patterns across runs',
      prompt:
        'Compare recent runs and highlight patterns in outcomes and failed tool calls. Distinguish observations from possible causes.',
    },
    {
      title: 'Explore environment knowledge',
      description: 'See what has been learned',
      prompt:
        'List my test environments and summarize their verified knowledge. Explain any uncertainty.',
    },
  ];
  private readonly history = viewChild<ElementRef<HTMLElement>>('history');
  private readonly composer = viewChild(AssistantComposer);
  private readonly toggle = viewChild('historyToggle', {
    read: ElementRef<HTMLButtonElement>,
  });
  private readonly historyPanel = viewChild<ElementRef<HTMLDialogElement>>('historyPanel');
  private readonly manager = viewChild<ElementRef<HTMLDialogElement>>('manager');

  private listVersion = 0;
  private selectionVersion = 0;
  private workspaceId?: string;
  private closed = false;
  private unwatch?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private request?: { workspaceId: string; id: string; content: string; requestId: string };
  private draftHistory = new Map<string, string>();

  constructor() {
    let wasHistory = false;

    effect(() => {
      const history = this.mobileHistory();

      if (wasHistory && !history && this.phone()) {
        afterNextRender(
          () => {
            if (!this.phone() || this.mobileHistory()) return;

            this.mobileHistoryButton()?.nativeElement.focus();

            this.scroll();
          },
          { injector: this.injector },
        );
      }
      wasHistory = history;
    });
    effect(() => {
      const id = this.workspaces.active()?.id;

      if (id !== this.workspaceId) {
        this.unwatch?.();

        clearTimeout(this.timer);

        this.workspaceId = id;
        this.listVersion++;
        this.selectionVersion++;

        this.loading.set(false);
        this.creating.set(false);
        this.listLoading.set(false);
        this.listError.set('');

        this.closeManagement();

        this.selected.set(null);
        this.messages.set([]);
        this.conversations.set([]);
        this.activeRequest.set(null);

        this.draft = '';
        this.request = undefined;

        this.draftHistory.clear();
        this.error.set('');

        if (id) void this.loadList(id);
      }
    });
    const viewport = () =>
      document.documentElement.style.setProperty(
        '--assistant-viewport-height',
        `${globalThis.visualViewport?.height ?? globalThis.innerHeight}px`,
      );

    viewport();

    globalThis.visualViewport?.addEventListener('resize', viewport);

    this.destroy.onDestroy(() => {
      globalThis.visualViewport?.removeEventListener('resize', viewport);

      document.documentElement.style.removeProperty('--assistant-viewport-height');

      this.closed = true;
      this.unwatch?.();

      clearTimeout(this.timer);
    });
  }

  private valid(workspaceId: string, id?: string) {
    return !this.closed && this.workspaceId === workspaceId && (!id || this.selected() === id);
  }

  private async loadList(workspaceId: string) {
    const version = ++this.listVersion;

    this.listLoading.set(true);
    this.listError.set('');

    try {
      const items = await this.api.list(workspaceId);

      if (this.valid(workspaceId) && version === this.listVersion) this.conversations.set(items);
    } catch (error) {
      if (this.valid(workspaceId) && version === this.listVersion)
        this.listError.set(this.message(error));
    } finally {
      if (this.valid(workspaceId) && version === this.listVersion) this.listLoading.set(false);
    }
  }

  protected retryHistory() {
    if (this.workspaceId) void this.loadList(this.workspaceId);
  }

  protected showMobileHistory() {
    if (!this.mobileHistory()) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { view: 'conversations' },
        queryParamsHandling: 'merge',
        state: { assistantHistory: true },
      });
    }
  }

  protected closeMobileHistory() {
    if (!this.mobileHistory()) return;

    if ((this.location.getState() as { assistantHistory?: boolean } | null)?.assistantHistory) {
      this.location.back();
    } else {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { view: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  protected resized() {
    const phone = globalThis.innerWidth <= 700;

    if (phone && !this.phone()) this.closeHistory(false);

    this.phone.set(phone);
  }

  protected showHistory() {
    const panel = this.historyPanel()?.nativeElement;

    if (!panel || panel.open) return;

    panel.showModal();

    this.historyOpen.set(true);
  }

  protected closeHistory(restoreFocus = true) {
    const panel = this.historyPanel()?.nativeElement;

    if (!panel?.open) return;

    panel.close();

    this.historyOpen.set(false);

    if (restoreFocus) this.toggle()?.nativeElement.focus();
  }

  protected dismissOnBackdrop(event: MouseEvent) {
    if (event.target === this.historyPanel()?.nativeElement) this.closeHistory();
  }

  protected startNew(closeHistory = true) {
    if (this.creating() || !this.selected()) return;
    if (closeHistory) {
      this.closeMobileHistory();
      this.closeHistory(false);
    }

    this.selectionVersion++;

    this.loading.set(false);
    this.reconnecting.set(false);
    this.draftHistory.set(this.selected() ?? 'new', this.draft);

    this.unwatch?.();

    clearTimeout(this.timer);

    this.selected.set(null);
    this.messages.set([]);
    this.draft = '';
    this.error.set('');
    this.pinned.set(true);

    if (!this.phone() && closeHistory) queueMicrotask(() => this.composer()?.focus());
  }

  protected async open(id: string) {
    if (this.creating()) return;

    this.closeMobileHistory();
    this.closeHistory();

    if (id === this.selected()) return;

    const version = ++this.selectionVersion;

    this.reconnecting.set(false);
    this.draftHistory.set(this.selected() ?? 'new', this.draft);
    this.unwatch?.();

    clearTimeout(this.timer);

    this.selected.set(id);
    this.messages.set([]);

    this.draft = this.draftHistory.get(id) ?? '';

    this.loading.set(true);
    this.error.set('');
    this.pinned.set(true);

    await this.reload();

    if (version === this.selectionVersion) this.loading.set(false);

    this.scroll();
  }

  private async reload() {
    const workspaceId = this.workspaceId,
      id = this.selected();

    if (!workspaceId || !id) return;

    const version = this.selectionVersion;
    try {
      const detail = await this.api.detail(workspaceId, id);

      if (!this.valid(workspaceId, id) || version !== this.selectionVersion) return;

      this.messages.set(detail.messages);
      this.scroll();

      if (detail.messages.some((message) => message.status === 'pending'))
        this.watch(workspaceId, id);
    } catch (error) {
      if (this.valid(workspaceId, id) && version === this.selectionVersion) this.fail(error);
    }
  }

  private watch(workspaceId: string, id: string) {
    this.unwatch?.();

    this.unwatch = this.api.watch(
      workspaceId,
      id,
      (message) => {
        if (!this.valid(workspaceId, id)) return;

        this.reconnecting.set(false);

        this.messages.update((items) => {
          const index = items.findIndex(
            (item) =>
              item.id === message.id ||
              (item.id.startsWith('local-') &&
                item.requestId === message.requestId &&
                item.role === message.role),
          );

          if (index < 0) return [...items, message];

          const result = items.slice();

          result[index] = message;

          return result;
        });
        this.scroll();
      },
      () => {
        if (this.valid(workspaceId, id)) {
          this.reconnecting.set(true);

          clearTimeout(this.timer);

          this.timer = setTimeout(() => void this.reload(), 2000);
        }
      },
    );
  }

  protected async send(question: string) {
    const workspaceId = this.workspaceId;

    if (
      !workspaceId ||
      !question.trim() ||
      this.busy() ||
      this.otherResponse() ||
      this.creating() ||
      this.loading()
    )
      return;

    this.error.set('');

    let id = this.selected();

    try {
      if (!id) {
        this.creating.set(true);

        const conversation = await this.api.create(workspaceId);

        if (!this.valid(workspaceId)) return;

        id = conversation.id;

        this.selectionVersion++;
        this.selected.set(id);
        this.draftHistory.delete('new');
        this.listVersion++;
        this.listLoading.set(false);
        this.creating.set(false);
        this.conversations.update((items) => [conversation, ...items]);
      }
      if (
        !this.request ||
        this.request.workspaceId !== workspaceId ||
        this.request.id !== id ||
        this.request.content !== question
      )
        this.request = { workspaceId, id, content: question, requestId: crypto.randomUUID() };

      const request = this.request;

      this.activeRequest.set(request);

      this.draft = '';

      this.draftHistory.delete(id);
      this.pinned.set(true);
      this.messages.update((items) => [
        ...items,
        {
          id: `local-user-${request.requestId}`,
          requestId: request.requestId,
          role: 'user',
          status: 'completed',
          content: question,
          sources: [],
          uncertainties: [],
          toolCalls: [],
        },
        {
          id: `local-assistant-${request.requestId}`,
          requestId: request.requestId,
          role: 'assistant',
          status: 'pending',
          content: '',
          sources: [],
          uncertainties: [],
          toolCalls: [],
        },
      ]);

      this.scroll();

      this.watch(workspaceId, id);

      await this.api.send(workspaceId, id, question, request.requestId);

      if (this.request === request) this.request = undefined;
      if (this.valid(workspaceId, id)) await this.reload();
      if (this.valid(workspaceId)) await this.loadList(workspaceId);
    } catch (error) {
      if (this.valid(workspaceId, id ?? undefined)) {
        this.fail(error);

        if (id) await this.reload();
      }
    } finally {
      if (!id && this.valid(workspaceId)) this.creating.set(false);

      if (this.activeRequest()?.workspaceId === workspaceId && this.activeRequest()?.id === id)
        this.activeRequest.set(null);

      if (
        this.valid(workspaceId, id ?? undefined) &&
        !this.messages().some((message) => message.status === 'pending')
      ) {
        this.unwatch?.();

        this.reconnecting.set(false);
      }
    }
  }

  protected async stop() {
    const workspaceId = this.workspaceId,
      id = this.selected();

    if (!workspaceId || !id || this.stopping() || !this.busy()) return;

    this.stopping.set(true);

    try {
      await this.api.stop(workspaceId, id);

      if (this.valid(workspaceId, id)) {
        if (this.activeRequest()?.id === id) this.activeRequest.set(null);

        await this.reload();
      }
    } catch (error) {
      if (this.valid(workspaceId, id)) this.fail(error);
    } finally {
      this.stopping.set(false);
    }
  }

  protected retry(message: AssistantMessage) {
    const index = this.messages().findIndex((item) => item.id === message.id);

    const previous = this.messages()
      .slice(0, index)
      .reverse()
      .find((item) => item.role === 'user');

    if (previous) void this.send(previous.content);
  }

  protected suggest(prompt: string) {
    this.draft = prompt;

    this.composer()?.focus();
  }

  protected scrolled() {
    const element = this.history()?.nativeElement;

    if (element)
      this.pinned.set(element.scrollHeight - element.scrollTop - element.clientHeight < 100);
  }

  protected jumpToLatest() {
    this.pinned.set(true);

    this.scroll();
  }

  private scroll() {
    if (!this.pinned() || this.mobileHistory()) return;

    requestAnimationFrame(() => {
      if (!this.closed) {
        const element = this.history()?.nativeElement;

        if (element) element.scrollTop = element.scrollHeight;
      }
    });
  }

  protected shortcut(event: KeyboardEvent) {
    if (this.mobileHistory() || this.manager()?.nativeElement.open) return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();

      this.startNew();
    }
  }

  protected manage(action: ConversationAction) {
    this.management.set(action);

    this.renameTitle = action.conversation.title;

    this.managementError.set('');

    requestAnimationFrame(() => {
      if (this.management() === action) this.manager()?.nativeElement.showModal();
    });
  }

  protected closeManagement() {
    const dialog = this.manager()?.nativeElement;

    if (dialog?.open) dialog.close();

    this.management.set(null);
  }

  protected async confirmManagement() {
    const action = this.management(),
      workspaceId = this.workspaceId;

    if (!action || !workspaceId || this.managementBusy()) return;

    this.managementBusy.set(true);

    try {
      if (action.kind === 'rename')
        await this.api.rename(workspaceId, action.conversation.id, this.renameTitle.trim());
      else {
        await this.api.remove(workspaceId, action.conversation.id);

        if (this.selected() === action.conversation.id && this.valid(workspaceId)) {
          this.startNew(false);

          this.draftHistory.delete(action.conversation.id);
        }
      }

      if (this.valid(workspaceId)) await this.loadList(workspaceId);

      if (this.management() === action) this.closeManagement();
    } catch (error) {
      if (this.management() === action) this.managementError.set(this.message(error));
    } finally {
      this.managementBusy.set(false);
    }
  }

  private message(error: unknown) {
    return error instanceof HttpErrorResponse
      ? error.error?.error?.message || 'The request could not be completed. Please try again.'
      : 'The request could not be completed. Please try again.';
  }

  private fail(error: unknown) {
    if (!this.closed) this.error.set(this.message(error));
  }
}
