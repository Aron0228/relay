import { Component, ElementRef, input, output, viewChild } from '@angular/core';
import { LucideDynamicIcon, LucideSearch, LucideX } from '@lucide/angular';

@Component({
  selector: 'app-relay-search',
  imports: [LucideDynamicIcon],
  template: `
    <div class="field" [class.disabled]="disabled()">
      <svg class="search-icon" [lucideIcon]="search" [size]="18" aria-hidden="true"></svg>
      <input
        #field
        type="search"
        [value]="value()"
        [attr.aria-label]="label()"
        [placeholder]="placeholder() || label()"
        [disabled]="disabled()"
        (input)="changed.emit(field.value)"
        (keydown.escape)="clear($event)"
      />
      @if (value()) {
        <button type="button" aria-label="Clear search" [disabled]="disabled()" (click)="clear()">
          <svg [lucideIcon]="close" [size]="18" aria-hidden="true"></svg>
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
      max-width: 480px;
      min-width: 0;
    }
    .field {
      display: flex;
      align-items: center;
      color: var(--color-muted);
      background: var(--color-surface);
      border: 1px solid var(--color-border);
      border-radius: 8px;
    }
    .field:focus-within {
      border-color: var(--color-focus);
    }
    .field.disabled {
      opacity: 0.6;
    }
    .search-icon {
      display: none;
    }
    input {
      flex: 1;
      min-width: 0;
      padding: 11px 13px;
      border: 0;
      border-radius: inherit;
      outline: 0;
      background: transparent;
      color: var(--color-text);
      font: inherit;
      font-size: 13px;
      letter-spacing: normal;
    }
    input::placeholder {
      color: var(--color-muted);
    }
    input::-webkit-search-cancel-button {
      display: none;
    }
    button {
      display: grid;
      place-items: center;
      align-self: stretch;
      flex: 0 0 44px;
      min-height: 36px;
      padding: 0;
      color: inherit;
      border: 0;
      border-radius: inherit;
      background: transparent;
      cursor: pointer;
    }
    button:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: -3px;
    }
    @media (max-width: 700px) {
      :host {
        max-width: none;
      }
      .field {
        min-height: 46px;
      }
      .search-icon {
        display: block;
        flex: none;
        margin-inline-start: 12px;
      }
      input {
        padding: 10px 12px;
        font-size: 1rem;
      }
      button {
        min-height: 44px;
      }
    }
  `,
})
export class RelaySearch {
  readonly label = input.required<string>();
  readonly placeholder = input('');
  readonly value = input('');
  readonly disabled = input(false);
  readonly changed = output<string>();

  protected readonly search = LucideSearch;
  protected readonly close = LucideX;

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected clear(event?: Event) {
    if (this.disabled() || !this.value()) return;

    event?.preventDefault();

    this.changed.emit('');

    this.field().nativeElement.focus();
  }
}
