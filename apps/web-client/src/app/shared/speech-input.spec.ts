import { TestBed } from '@angular/core/testing';
import { SpeechInput } from './speech-input';

class RecognitionStub {
  lang = '';
  continuous = false;
  interimResults = false;
  onresult?: (event: { results: { transcript: string }[][] }) => void;
  onerror?: (event: { error: string }) => void;
  onend?: () => void;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
}

afterEach(() => vi.unstubAllGlobals());

it('preserves the draft, replaces interim words and stops the microphone on disposal', () => {
  const recognition = new RecognitionStub();

  vi.stubGlobal(
    'SpeechRecognition',
    class {
      constructor() {
        return recognition;
      }
    },
  );
  vi.stubGlobal('isSecureContext', true);

  const fixture = TestBed.createComponent(SpeechInput);

  fixture.componentInstance.value.set('foo');

  fixture.detectChanges();

  const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;

  button.click();
  fixture.detectChanges();

  expect(recognition.start).toHaveBeenCalledOnce();
  expect(button.getAttribute('aria-pressed')).toBe('true');

  recognition.onresult!({ results: [[{ transcript: 'bar' }]] });
  recognition.onresult!({ results: [[{ transcript: 'bar baz' }]] });

  expect(fixture.componentInstance.value()).toBe('foo bar baz');

  button.click();
  fixture.detectChanges();

  expect(recognition.stop).toHaveBeenCalledOnce();
  expect(button.getAttribute('aria-pressed')).toBe('false');

  fixture.destroy();

  expect(recognition.abort).toHaveBeenCalledOnce();
});

it('shows an actionable error when speech permission is denied', () => {
  const recognition = new RecognitionStub();

  vi.stubGlobal(
    'SpeechRecognition',
    class {
      constructor() {
        return recognition;
      }
    },
  );
  vi.stubGlobal('isSecureContext', true);

  const fixture = TestBed.createComponent(SpeechInput);

  fixture.detectChanges();
  fixture.nativeElement.querySelector('button').click();

  recognition.onerror!({ error: 'not-allowed' });

  fixture.detectChanges();

  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
    'Allow microphone and speech access',
  );
  expect(fixture.componentInstance.value()).toBe('');

  fixture.destroy();
});
