import {
  Component,
  ElementRef,
  effect,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { SpeechInput } from '../../shared/speech-input';
import { FormsModule } from '@angular/forms';
import { LucideDynamicIcon, LucideArrowUp } from '@lucide/angular';

@Component({
  selector: 'app-assistant-composer',
  imports: [FormsModule, LucideDynamicIcon, SpeechInput],
  template: `<div class="composer" [class.active]="value().trim()">
    <textarea
      #field
      id="assistant-question"
      aria-label="Message Assistant"
      rows="1"
      maxlength="4000"
      [ngModel]="value()"
      (ngModelChange)="change($event)"
      (keydown)="keydown($event)"
      placeholder="Ask about your workspace…"
      [readOnly]="disabled() || dictating()"
    ></textarea>
    <div class="composer-bottom">
      <app-speech-input
        [value]="value()"
        (valueChange)="change($event)"
        [disabled]="disabled()"
        (active)="dictating.set($event)"
      />
      @if (busy()) {
        <button
          class="send stop"
          type="button"
          aria-label="Stop response"
          title="Stop response"
          (click)="stopped.emit()"
          [disabled]="stopping()"
        >
          <span class="square"></span>
        </button>
      } @else {
        <button
          class="send"
          type="button"
          aria-label="Send message"
          title="Send message (Enter)"
          (click)="submit()"
          [disabled]="disabled() || dictating() || !value().trim()"
        >
          <svg [lucideIcon]="arrow" [size]="18" aria-hidden="true"></svg>
        </button>
      }
    </div>
  </div>`,
  styles: `
    :host {
      display: block;
    }
    .composer {
      padding: 14px 14px 10px 18px;
      border: 1px solid var(--color-border);
      border-radius: 16px;
      background: var(--color-surface);
      transition: border-color 0.15s;
    }
    .composer:focus-within {
      border-color: var(--color-primary);
    }
    textarea {
      display: block;
      width: 100%;
      resize: none;
      border: 0;
      outline: none;
      background: transparent;
      color: var(--color-text);
      font: inherit;
      line-height: 1.6;
      min-height: 28px;
      max-height: 180px;
      padding: 0;
      overflow-y: auto;
    }
    textarea::placeholder {
      color: var(--color-muted);
    }
    .composer-bottom {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 12px;
      padding-top: 10px;
    }

    .send {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border: 0;
      border-radius: 10px;
      background: var(--color-primary);
      color: var(--color-on-primary);
      cursor: pointer;
    }
    .send:hover {
      background: var(--color-primary-hover);
    }
    .send:disabled {
      opacity: 0.35;
      cursor: default;
    }
    button:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: 3px;
    }
    .stop {
      background: var(--color-text);
      color: var(--color-content);
    }
    .stop:hover {
      background: var(--color-button-hover);
    }
    .square {
      width: 11px;
      height: 11px;
      background: currentColor;
      border-radius: 2px;
    }

    @media (max-width: 800px) {
      .composer {
        padding: 12px;
      }
    }

    @media (max-width: 700px) {
      .composer {
        padding: 8px 8px 5px 12px;
        border-radius: 12px;
      }
      textarea {
        font-size: 1rem;
        max-height: min(150px, calc(var(--assistant-viewport-height, 100dvh) / 4));
      }
      .composer-bottom {
        padding-top: 2px;
        gap: 8px;
      }
      .send {
        width: 44px;
        height: 44px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .composer {
        transition: none;
      }
    }
  `,
})
export class AssistantComposer {
  readonly value = model('');
  readonly multilineEnter = input(false);
  readonly busy = input(false);
  readonly stopping = input(false);
  readonly disabled = input(false);
  readonly submitted = output<string>();
  readonly stopped = output<void>();

  protected readonly dictating = signal(false);
  protected readonly arrow = LucideArrowUp;

  private readonly field = viewChild<ElementRef<HTMLTextAreaElement>>('field');

  constructor() {
    effect(() => {
      this.value();
      queueMicrotask(() => this.resize());
    });
  }

  protected change(value: string) {
    this.value.set(value);
    this.resize();
  }
  protected keydown(event: KeyboardEvent) {
    if (
      event.key === 'Enter' &&
      (!this.multilineEnter() || event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.isComposing &&
      !this.busy()
    ) {
      event.preventDefault();

      this.submit();
    }
  }
  protected submit() {
    if (!this.busy() && !this.disabled() && !this.dictating() && this.value().trim())
      this.submitted.emit(this.value().trim());
  }
  private resize() {
    const field = this.field()?.nativeElement;

    if (field) {
      field.style.height = 'auto';

      const limit = this.multilineEnter()
        ? Math.min(150, (globalThis.visualViewport?.height ?? globalThis.innerHeight) / 4)
        : 180;

      field.style.height = `${Math.min(field.scrollHeight, limit)}px`;
    }
  }
  focus() {
    this.field()?.nativeElement.focus();
  }
}
