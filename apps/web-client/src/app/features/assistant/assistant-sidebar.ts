import {
  ElementRef,
  inject,
  Component,
  input,
  output,
  signal,
  computed,
  viewChild,
  afterNextRender,
  booleanAttribute,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideDynamicIcon, LucideEllipsis, LucideSearch, LucideX } from '@lucide/angular';
import { Conversation } from './assistant.models';

export interface ConversationAction {
  kind: 'rename' | 'delete';
  conversation: Conversation;
}
@Component({
  selector: 'app-assistant-sidebar',
  host: {
    '[class.mobile]': 'mobile()',
    '[attr.tabindex]': 'mobile() ? -1 : null',
    '(keydown.escape)': 'dismissHistory()',
  },
  imports: [FormsModule, LucideDynamicIcon],
  template: `
    <div class="search">
      <svg [lucideIcon]="icons.search" [size]="16" aria-hidden="true"></svg>
      <input
        #search
        type="search"
        aria-label="Search conversations"
        placeholder="Search conversations"
        [ngModel]="query()"
        (ngModelChange)="query.set($event)"
      />
      @if (query()) {
        <button
          type="button"
          class="clear"
          aria-label="Clear search"
          (click)="query.set(''); search.focus()"
        >
          <svg [lucideIcon]="icons.close" [size]="17" aria-hidden="true"></svg>
        </button>
      }
    </div>
    <nav aria-label="Conversation history">
      @if (error()) {
        <div class="history-status" role="alert">
          <p>Could not load conversations. {{ error() }}</p>
          <button type="button" class="text-action" (click)="retried.emit()">Retry</button>
        </div>
      }
      @if (loading() && !conversations().length) {
        <p class="history-status" role="status">Loading conversations…</p>
      } @else if (filtered().length) {
        @for (group of groups(); track group.label) {
          @if (group.label) {
            <h2 class="section-label">{{ group.label }}</h2>
          }
          @for (item of group.items; track item.id) {
            <div class="conversation" [class.selected]="selected() === item.id">
              <button
                class="conversation-title"
                type="button"
                [attr.aria-current]="selected() === item.id ? 'page' : null"
                [title]="item.title"
                [disabled]="switchingDisabled()"
                (click)="opened.emit(item.id)"
                (keydown)="navigate($event)"
              >
                <span>{{ item.title }}</span>
              </button>
              @if (mobile()) {
                <button
                  class="row-options"
                  type="button"
                  [attr.aria-label]="'Options for ' + item.title"
                  [disabled]="switchingDisabled()"
                  (click)="showOptions(item)"
                >
                  <svg [lucideIcon]="icons.more" [size]="19" aria-hidden="true"></svg>
                </button>
              } @else {
                <details class="menu">
                  <summary aria-label="Conversation options" [title]="'Options for ' + item.title">
                    <svg [lucideIcon]="icons.more" [size]="16" aria-hidden="true"></svg>
                  </summary>
                  <div class="menu-items">
                    <button
                      type="button"
                      (click)="
                        closeMenu($event); action.emit({ kind: 'rename', conversation: item })
                      "
                    >
                      Rename
                    </button>
                    <button
                      class="danger"
                      type="button"
                      (click)="
                        closeMenu($event); action.emit({ kind: 'delete', conversation: item })
                      "
                    >
                      Delete
                    </button>
                  </div>
                </details>
              }
            </div>
          }
        }
      } @else if (!error()) {
        <div class="history-status" role="status">
          <p>
            {{
              query()
                ? 'No matching conversations.'
                : mobile()
                  ? 'No conversations yet.'
                  : 'Your conversations will appear here.'
            }}
          </p>
        </div>
      }
    </nav>
    @if (mobile()) {
      <dialog #optionsDialog class="options-sheet" aria-labelledby="conversation-options-title">
        <h2 id="conversation-options-title">{{ options()?.title }}</h2>
        <button type="button" (click)="chooseAction('rename')">Rename</button>
        <button type="button" class="danger" (click)="chooseAction('delete')">Delete</button>
        <button type="button" (click)="optionsDialog.close()">Cancel</button>
      </dialog>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
      height: 100%;
      padding: 16px 10px 12px;
      background: var(--color-background);
      box-sizing: border-box;
    }
    button,
    input {
      font: inherit;
    }
    button {
      cursor: pointer;
      color: var(--color-text);
    }
    nav {
      overflow-y: auto;
      flex: 1;
      min-height: 0;
    }
    .section-label {
      font-size: 10px;
      letter-spacing: 0.05em;
      color: var(--color-muted);
      margin: 4px 10px 10px;
    }
    .conversation {
      display: flex;
      align-items: center;
      border-radius: 7px;
      position: relative;
      min-width: 0;
      margin: 2px 0;
    }
    .conversation:hover,
    .conversation.selected {
      background: var(--color-surface);
    }
    .conversation.selected .conversation-title {
      color: var(--color-text);
    }
    .conversation-title {
      flex: 1;
      min-width: 0;
      text-overflow: ellipsis;
      overflow: hidden;
      white-space: nowrap;
      text-align: left;
      background: none;
      border: 0;
      padding: 11px 10px;
      font-size: 12px;
      color: var(--color-muted);
    }
    .menu {
      flex-shrink: 0;
    }
    summary {
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      list-style: none;
      color: var(--color-muted);
      width: 28px;
      height: 30px;
      margin-right: 4px;
      border-radius: 6px;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    summary:hover {
      color: var(--color-primary);
    }
    .menu-items {
      position: absolute;
      z-index: 30;
      right: 0;
      top: 36px;
      min-width: 130px;
      background: var(--color-surface);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      padding: 4px;
    }
    .menu-items button {
      display: block;
      width: 100%;
      padding: 9px;
      border: 0;
      background: transparent;
      text-align: left;
      font-size: 12px;
      border-radius: 5px;
    }
    .menu-items button:hover {
      background: var(--color-selected);
    }
    .menu-items .danger {
      color: var(--color-error);
    }
    .empty {
      font-size: 12px;
      color: var(--color-muted);
      line-height: 1.6;
      margin: 12px 10px;
    }

    .search {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0 6px 18px;
      color: var(--color-muted);
    }
    .search input {
      min-width: 0;
      width: 100%;
      color: var(--color-text);
      background: transparent;
      border: 0;
      outline: none;
      font-size: 12px;
    }
    button:focus-visible,
    summary:focus-visible,
    input:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: 2px;
    }
    .history-status {
      margin: 12px 10px;
      color: var(--color-muted);
      font-size: 0.875rem;
    }
    .history-status p {
      margin: 0 0 4px;
    }
    .text-action,
    .clear,
    .row-options {
      border: 0;
      background: transparent;
      min-height: 44px;
    }
    .text-action {
      color: var(--color-primary);
      padding: 0;
    }
    :host(.mobile) {
      padding: 12px max(16px, env(safe-area-inset-right)) 0 max(16px, env(safe-area-inset-left));
    }
    :host(.mobile) .search {
      margin: 0 0 10px;
      min-height: 46px;
      padding-inline: 12px 3px;
      border: 1px solid var(--color-border);
      border-radius: 8px;
      background: var(--color-surface);
      gap: 8px;
    }
    :host(.mobile) .search input {
      font-size: 1rem;
      min-height: 44px;
      outline: none;
    }
    .search input::-webkit-search-cancel-button {
      display: none;
    }
    :host(.mobile) .search:focus-within {
      border-color: var(--color-focus);
    }
    .clear,
    .row-options {
      display: grid;
      place-items: center;
      flex: 0 0 44px;
      width: 44px;
      padding: 0;
      color: var(--color-muted);
    }
    :host(.mobile) .section-label {
      margin: 15px 8px 4px;
      font-size: 0.75rem;
      font-weight: 600;
      letter-spacing: 0;
    }
    :host(.mobile) .conversation {
      border-bottom: 1px solid var(--color-border);
      border-radius: 0;
      margin: 0;
    }
    :host(.mobile) .conversation-title {
      min-height: 52px;
      padding: 10px 8px;
      color: var(--color-text);
      font-size: 0.9375rem;
      line-height: 1.35;
      white-space: normal;
    }
    :host(.mobile) .conversation-title span {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
    :host(.mobile) .selected {
      box-shadow: inset 2px 0 var(--color-primary);
    }
    .options-sheet {
      width: 100%;
      max-width: 100%;
      max-height: 85dvh;
      margin: auto 0 0;
      padding: 12px 16px max(12px, env(safe-area-inset-bottom));
      border: 1px solid var(--color-border);
      border-radius: 14px 14px 0 0;
      background: var(--color-surface);
      color: var(--color-text);
    }
    .options-sheet::backdrop {
      background: rgb(0 0 0 / 0.55);
    }
    .options-sheet h2 {
      margin: 4px 8px 8px;
      font-size: 1rem;
      overflow-wrap: anywhere;
    }
    .options-sheet button {
      display: block;
      width: 100%;
      padding: 12px 8px;
      text-align: left;
      background: transparent;
      border: 0;
      min-height: 44px;
    }
    .options-sheet .danger {
      color: var(--color-error);
    }
    .options-sheet button:hover {
      background: var(--color-selected);
    }
    @media (hover: hover) {
      .menu:not([open]) {
        opacity: 0;
      }
      .conversation:hover .menu,
      .conversation:focus-within .menu {
        opacity: 1;
      }
    }
  `,
})
export class AssistantSidebar {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly mobile = input(false, { transform: booleanAttribute });
  readonly loading = input(false);
  readonly error = input('');
  readonly switchingDisabled = input(false);
  readonly retried = output<void>();
  readonly dismissed = output<void>();

  protected readonly options = signal<Conversation | null>(null);

  private readonly optionsDialog = viewChild<ElementRef<HTMLDialogElement>>('optionsDialog');

  readonly conversations = input.required<Conversation[]>();
  readonly selected = input<string | null>(null);
  readonly opened = output<string>();
  readonly action = output<ConversationAction>();

  protected readonly query = signal('');
  protected readonly filtered = computed(() =>
    this.conversations().filter((item) =>
      item.title.toLowerCase().includes(this.query().toLowerCase()),
    ),
  );
  protected readonly groups = computed(() => {
    const items = this.filtered();

    if (!this.mobile()) return [{ label: 'Recent', items }];

    const dates = items.map((item) => Date.parse(item.updatedAt ?? ''));

    if (dates.some((date) => !Number.isFinite(date))) return [{ label: '', items }];

    const today = new Date();

    const midnight = (offset: number) =>
      new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset).getTime();

    const ranges = [
      { label: 'Today', since: midnight(0) },
      { label: 'Yesterday', since: midnight(1) },
      { label: 'Previous 7 days', since: midnight(7) },
      { label: 'Previous 30 days', since: midnight(30) },
      { label: 'Older', since: -Infinity },
    ].map((range) => ({ ...range, items: [] as Conversation[] }));

    items.forEach((item, index) =>
      ranges.find((range) => dates[index] >= range.since)?.items.push(item),
    );

    return ranges.filter((range) => range.items.length);
  });

  protected readonly icons = {
    more: LucideEllipsis,
    search: LucideSearch,
    close: LucideX,
  };

  constructor() {
    afterNextRender(() => {
      if (this.mobile()) this.host.nativeElement.focus();
    });
  }

  protected showOptions(item: Conversation) {
    this.options.set(item);

    this.optionsDialog()?.nativeElement.showModal();
  }

  protected dismissHistory() {
    if (this.mobile() && !this.optionsDialog()?.nativeElement.open) this.dismissed.emit();
  }

  protected chooseAction(kind: ConversationAction['kind']) {
    const conversation = this.options();

    this.optionsDialog()?.nativeElement.close();

    if (conversation) this.action.emit({ kind, conversation });
  }

  protected closeMenu(event: Event) {
    (event.target as HTMLElement).closest('details')?.removeAttribute('open');
  }
  protected navigate(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;

    event.preventDefault();

    const buttons = Array.from(
      (event.target as HTMLElement)
        .closest('nav')!
        .querySelectorAll<HTMLButtonElement>('.conversation-title'),
    );

    const index = buttons.indexOf(event.target as HTMLButtonElement);

    buttons[
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    ]?.focus();
  }
}
