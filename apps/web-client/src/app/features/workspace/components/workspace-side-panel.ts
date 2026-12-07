import { LucideDynamicIcon, LucideX } from '@lucide/angular';
import { Component, ElementRef, afterNextRender, inject, input, output } from '@angular/core';

@Component({
  selector: 'app-workspace-side-panel',
  imports: [LucideDynamicIcon],
  template: `
    <dialog (cancel)="$event.preventDefault(); closed.emit()" [attr.aria-label]="title()">
      <header>
        <h2>{{ title() }}</h2>
        <button type="button" aria-label="Close panel" (click)="closed.emit()">
          <svg [lucideIcon]="closeIcon" [size]="20" aria-hidden="true"></svg>
        </button>
      </header>
      <div class="body"><ng-content /></div>
    </dialog>
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      position: fixed;
      inset: 0 0 0 auto;
      margin: 0;
      width: min(440px, 100%);
      height: 100dvh;
      max-height: 100dvh;
      max-width: 100%;
      padding: 0;
      border: 0;
      border-left: 1px solid var(--color-border);
      background: var(--color-surface);
      color: var(--color-text);
    }
    dialog::backdrop {
      background: rgb(0 0 0 / 45%);
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 24px;
      border-bottom: 1px solid var(--color-border);
    }
    h2 {
      margin: 0;
      font-size: 18px;
      font-weight: 550;
    }
    button {
      display: grid;
      place-items: center;
      padding: 0;
      cursor: pointer;
      background: var(--color-content);
      color: var(--color-text);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      width: 32px;
      height: 32px;
      font-size: 24px;
    }
    button:hover {
      color: var(--color-primary);
    }
    .body {
      padding: 24px;
    }
    @media (max-width: 700px) {
      dialog {
        width: 100%;
        border-left: 0;
      }
      header {
        position: sticky;
        top: 0;
        z-index: 1;
        background: var(--color-background);
        padding: env(safe-area-inset-top) max(8px, env(safe-area-inset-right)) 0
          max(16px, env(safe-area-inset-left));
        min-height: 56px;
      }
      h2 {
        font-size: 1rem;
        overflow-wrap: anywhere;
      }
      button {
        width: 44px;
        height: 44px;
        flex: none;
        background: transparent;
        border: 0;
      }
      .body {
        padding: 16px max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom))
          max(16px, env(safe-area-inset-left));
      }
    }
  `,
})
export class WorkspaceSidePanel {
  protected readonly closeIcon = LucideX;

  readonly title = input.required<string>();
  readonly closed = output<void>();

  private readonly element = inject(ElementRef<HTMLElement>);

  constructor() {
    afterNextRender(() => this.element.nativeElement.querySelector('dialog')!.showModal());
  }
}
