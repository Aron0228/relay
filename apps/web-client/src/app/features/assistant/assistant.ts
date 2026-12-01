import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import {
  LucideDynamicIcon,
  LucidePanelLeft,
  LucideSparkle,
  LucideArrowDown,
  LucideX,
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
  template: ` <div
      class="chat-shell"
      tabindex="-1"
      role="region"
      aria-label="Assistant chat"
      [class.history-open]="historyOpen()"
      (keydown.escape)="closeHistory()"
      (keydown)="shortcut($event)"
    >
      @if (historyOpen()) {
        <button
          class="history-scrim"
          aria-label="Close conversation history"
          (click)="closeHistory()"
        ></button>
        <aside id="conversation-sidebar">
          <app-assistant-sidebar
            [conversations]="conversations()"
            [selected]="selected()"
            [modal]="compact()"
            (created)="startNew()"
            (opened)="open($event)"
            (action)="manage($event)"
          />
        </aside>
      }
      <main class="chat-main" [attr.inert]="compact() && historyOpen() ? '' : null">
        <header class="chat-header">
          <div class="header-leading">
            <button
              #historyToggle
              appIconButton
              type="button"
              aria-label="Toggle conversation history"
              aria-controls="conversation-sidebar"
              [attr.aria-expanded]="historyOpen()"
              (click)="toggleHistory()"
            >
              <svg [lucideIcon]="icons.panel" [size]="18" aria-hidden="true"></svg>
            </button>
            <h1 class="conversation-name">{{ title() }}</h1>
          </div>
        </header>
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
              [disabled]="loading() || otherResponse() || stopping()"
              (submitted)="send($event)"
              (stopped)="stop()"
            />
          </div>
        </div>
      </main>
    </div>
    <dialog #manager aria-labelledby="conversation-dialog-title" (cancel)="management.set(null)">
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
  host: { '(window:resize)': 'resized()' },
})
export class AssistantPage {
  private readonly api = inject(AssistantApi);
  private readonly workspaces = inject(WorkspaceService);
  private readonly destroy = inject(DestroyRef);
  protected readonly conversations = signal<Conversation[]>([]);
  protected readonly messages = signal<AssistantMessage[]>([]);
  protected readonly selected = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly loading = signal(false);
  protected readonly stopping = signal(false);
  protected readonly reconnecting = signal(false);
  protected readonly pinned = signal(true);
  protected readonly compact = signal(globalThis.innerWidth <= 1000);
  protected readonly historyOpen = signal(globalThis.innerWidth > 1000);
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
    panel: LucidePanelLeft,
    sparkle: LucideSparkle,
    down: LucideArrowDown,
    close: LucideX,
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
  private readonly manager = viewChild<ElementRef<HTMLDialogElement>>('manager');
  private workspaceId?: string;
  private closed = false;
  private unwatch?: () => void;
  private timer?: ReturnType<typeof setTimeout>;
  private request?: { workspaceId: string; id: string; content: string; requestId: string };
  private draftHistory = new Map<string, string>();
  constructor() {
    effect(() => {
      const id = this.workspaces.active()?.id;
      if (id !== this.workspaceId) {
        this.unwatch?.();
        clearTimeout(this.timer);
        this.workspaceId = id;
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
    try {
      const items = await this.api.list(workspaceId);
      if (this.valid(workspaceId)) this.conversations.set(items);
    } catch (error) {
      if (this.valid(workspaceId)) this.fail(error);
    }
  }

  protected resized() {
    const compact = globalThis.innerWidth <= 1000;
    if (compact !== this.compact()) {
      this.compact.set(compact);
      this.historyOpen.set(!compact);
    }
  }

  protected toggleHistory() {
    this.historyOpen.set(!this.historyOpen());
    if (this.historyOpen() && this.compact())
      requestAnimationFrame(() =>
        document.querySelector<HTMLButtonElement>('#conversation-sidebar button')?.focus(),
      );
  }

  protected closeHistory() {
    this.historyOpen.set(false);
    this.toggle()?.nativeElement.focus();
  }

  protected startNew() {
    this.draftHistory.set(this.selected() ?? 'new', this.draft);
    this.unwatch?.();
    clearTimeout(this.timer);
    this.selected.set(null);
    this.messages.set([]);
    this.draft = '';
    this.error.set('');
    this.pinned.set(true);
    if (globalThis.innerWidth <= 1000) this.historyOpen.set(false);
    queueMicrotask(() => this.composer()?.focus());
  }

  protected async open(id: string) {
    this.draftHistory.set(this.selected() ?? 'new', this.draft);
    this.unwatch?.();
    clearTimeout(this.timer);
    this.selected.set(id);
    this.messages.set([]);
    this.draft = this.draftHistory.get(id) ?? '';
    this.loading.set(true);
    this.error.set('');
    this.pinned.set(true);
    if (globalThis.innerWidth <= 1000) this.historyOpen.set(false);
    await this.reload();
    if (this.selected() === id) this.loading.set(false);
    this.scroll();
  }

  private async reload() {
    const workspaceId = this.workspaceId,
      id = this.selected();
    if (!workspaceId || !id) return;
    try {
      const detail = await this.api.detail(workspaceId, id);
      if (!this.valid(workspaceId, id)) return;
      this.messages.set(detail.messages);
      this.scroll();
      if (detail.messages.some((message) => message.status === 'pending'))
        this.watch(workspaceId, id);
    } catch (error) {
      if (this.valid(workspaceId, id)) this.fail(error);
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
    if (!workspaceId || !question.trim() || this.busy() || this.otherResponse()) return;
    this.error.set('');
    let id = this.selected();
    try {
      if (!id) {
        const conversation = await this.api.create(workspaceId);
        if (!this.valid(workspaceId)) return;
        id = conversation.id;
        this.selected.set(id);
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
    if (!workspaceId || !id || this.stopping()) return;
    this.stopping.set(true);
    try {
      await this.api.stop(workspaceId, id);
      if (this.valid(workspaceId, id)) {
        this.activeRequest.set(null);
        await this.reload();
      }
    } catch (error) {
      this.fail(error);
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
    if (!this.pinned()) return;
    requestAnimationFrame(() => {
      if (!this.closed) {
        const element = this.history()?.nativeElement;
        if (element) element.scrollTop = element.scrollHeight;
      }
    });
  }

  protected shortcut(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.startNew();
    }
  }

  protected manage(action: ConversationAction) {
    this.management.set(action);
    this.renameTitle = action.conversation.title;
    this.managementError.set('');
    this.manager()?.nativeElement.showModal();
  }

  protected closeManagement() {
    this.manager()?.nativeElement.close();
    this.management.set(null);
  }

  protected async confirmManagement() {
    const action = this.management(),
      workspaceId = this.workspaceId;
    if (!action || !workspaceId) return;
    this.managementBusy.set(true);
    try {
      if (action.kind === 'rename')
        await this.api.rename(workspaceId, action.conversation.id, this.renameTitle.trim());
      else {
        await this.api.remove(workspaceId, action.conversation.id);
        if (this.selected() === action.conversation.id) this.startNew();
      }
      await this.loadList(workspaceId);
      this.closeManagement();
    } catch (error) {
      this.managementError.set(this.message(error));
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
