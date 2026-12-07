import { Component, OnDestroy, effect, input, model, output, signal } from '@angular/core';
import { LucideDynamicIcon, LucideMic, LucideSquare } from '@lucide/angular';
import { IconButton } from './icon-button';

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

@Component({
  selector: 'app-speech-input',
  imports: [IconButton, LucideDynamicIcon],
  template: `
    <button
      appIconButton
      type="button"
      [attr.aria-label]="listening() ? 'Stop dictation' : 'Dictate message'"
      [attr.aria-pressed]="listening()"
      [title]="
        supported
          ? listening()
            ? 'Stop dictation'
            : 'Dictate message'
          : 'Speech recognition is unavailable in this browser'
      "
      [disabled]="disabled() || !supported"
      [class.listening]="listening()"
      (click)="toggle()"
    >
      <svg [lucideIcon]="listening() ? stop : mic" [size]="18" aria-hidden="true"></svg>
    </button>
    @if (error()) {
      <span class="speech-error" role="alert">{{ error() }}</span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
    }
    .listening {
      color: var(--color-primary);
      background: var(--color-selected);
    }
    .speech-error {
      color: var(--color-muted);
      font-size: 12px;
      max-width: 220px;
      margin-left: 8px;
    }
  `,
})
export class SpeechInput implements OnDestroy {
  readonly value = model('');
  readonly disabled = input(false);
  readonly active = output<boolean>();

  protected readonly listening = signal(false);
  protected readonly error = signal('');
  protected readonly mic = LucideMic;
  protected readonly stop = LucideSquare;

  private readonly factory =
    (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition;

  protected readonly supported = Boolean(this.factory && window.isSecureContext);

  private recognition?: Recognition;
  private lastTranscript = '';

  constructor() {
    effect(() => {
      if (this.listening() && (this.disabled() || this.value() !== this.lastTranscript)) {
        this.recognition?.abort();

        this.setListening(false);
      }
    });
  }

  protected toggle() {
    if (this.listening()) {
      this.recognition?.stop();

      return;
    }

    if (!this.factory || !this.supported || this.disabled()) return;

    this.error.set('');

    const prefix = this.value().trimEnd();

    this.lastTranscript = this.value();

    const recognition = new this.factory();

    this.recognition = recognition;

    recognition.lang = navigator.language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(' ')
        .trim();

      this.lastTranscript = [prefix, transcript].filter(Boolean).join(' ').slice(0, 4000);

      this.value.set(this.lastTranscript);
    };
    recognition.onerror = (event) => {
      if (event.error !== 'aborted') {
        this.error.set(
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? 'Allow microphone and speech access to dictate.'
            : event.error === 'no-speech'
              ? 'No speech detected. Try again.'
              : 'Dictation is unavailable. Please try again.',
        );
      }

      this.setListening(false);
    };
    recognition.onend = () => this.setListening(false);

    try {
      recognition.start();

      this.setListening(true);
    } catch {
      this.error.set('Dictation could not start. Please try again.');
      this.setListening(false);
    }
  }

  private setListening(value: boolean) {
    this.listening.set(value);

    this.active.emit(value);
  }

  ngOnDestroy() {
    if (this.recognition) {
      this.recognition.onresult = null;
      this.recognition.onerror = null;
      this.recognition.onend = null;

      this.recognition.abort();
    }
  }
}
