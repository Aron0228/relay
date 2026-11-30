import { ElementRef, inject, Component, input, output, signal, computed } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideDynamicIcon, LucidePlus, LucideEllipsis, LucideSearch } from '@lucide/angular';
import { Conversation } from './assistant.models';

export interface ConversationAction {
  kind: 'rename' | 'delete';
  conversation: Conversation;
}
@Component({
  selector: 'app-assistant-sidebar',
  host: { '(keydown.tab)': 'trap($event)' },
  imports: [FormsModule, LucideDynamicIcon],
  template: `
    <header><span>Conversations</span></header>
    <button class="new" type="button" (click)="created.emit()">
      <svg [lucideIcon]="icons.plus" [size]="16" aria-hidden="true"></svg>New conversation<kbd
        >⌘ K</kbd
      >
    </button>
    @if (conversations().length > 5) {
      <label class="search"
        ><svg [lucideIcon]="icons.search" [size]="14" aria-hidden="true"></svg
        ><input
          aria-label="Find a conversation"
          placeholder="Find a conversation"
          [ngModel]="query()"
          (ngModelChange)="query.set($event)"
      /></label>
    }
    <nav aria-label="Conversation history">
      <p class="section-label">Recent</p>
      @for (item of filtered(); track item.id) {
        <div class="conversation" [class.selected]="selected() === item.id">
          <button
            class="conversation-title"
            type="button"
            [attr.aria-current]="selected() === item.id ? 'page' : null"
            [title]="item.title"
            (click)="opened.emit(item.id)"
            (keydown)="navigate($event)"
          >
            {{ item.title }}
          </button>
          <details class="menu">
            <summary aria-label="Conversation options" [title]="'Options for ' + item.title">
              <svg [lucideIcon]="icons.more" [size]="16" aria-hidden="true"></svg>
            </summary>
            <div class="menu-items">
              <button
                type="button"
                (click)="action.emit({ kind: 'rename', conversation: item }); closeMenu($event)"
              >
                Rename</button
              ><button
                class="danger"
                type="button"
                (click)="action.emit({ kind: 'delete', conversation: item }); closeMenu($event)"
              >
                Delete
              </button>
            </div>
          </details>
        </div>
      } @empty {
        <p class="empty">
          {{ query() ? 'No matching conversations.' : 'Your conversations will appear here.' }}
        </p>
      }
    </nav>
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
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 6px 12px;
      font-size: 12px;
      font-weight: 600;
      color: var(--color-muted);
    }
    button,
    input {
      font: inherit;
    }
    button {
      cursor: pointer;
      color: var(--color-text);
    }
    .new {
      display: flex;
      align-items: center;
      gap: 9px;
      border: 1px solid var(--color-border);
      border-radius: 8px;
      background: transparent;
      padding: 10px;
      font-size: 12px;
      text-align: left;
      margin: 0 4px 20px;
    }
    .new:hover {
      background: var(--color-surface);
    }
    kbd {
      margin-left: auto;
      font: inherit;
      color: var(--color-muted);
      font-size: 10px;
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
  readonly modal = input(false);
  readonly conversations = input.required<Conversation[]>();
  readonly selected = input<string | null>(null);
  readonly created = output<void>();
  readonly opened = output<string>();
  readonly action = output<ConversationAction>();
  protected readonly query = signal('');
  protected readonly filtered = computed(() =>
    this.conversations().filter((item) =>
      item.title.toLowerCase().includes(this.query().toLowerCase()),
    ),
  );
  protected readonly icons = {
    plus: LucidePlus,
    more: LucideEllipsis,
    search: LucideSearch,
  };
  protected trap(raw: Event) {
    const event = raw as KeyboardEvent;
    if (!this.modal()) return;
    const elements = Array.from(
      this.host.nativeElement.querySelectorAll<HTMLElement>('button,input,summary'),
    ).filter((element) => element.getClientRects().length > 0);
    const first = elements[0],
      last = elements.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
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
