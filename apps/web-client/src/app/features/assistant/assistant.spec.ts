import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AssistantPage } from './assistant';
import { AssistantApi } from './assistant.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { ConversationDetail } from './assistant.models';

const answer: ConversationDetail = {
  conversation: { id: 'foo', title: 'foo' },
  historyLimit: 40,
  messages: [
    {
      id: 'question',
      role: 'user',
      status: 'completed',
      content: 'foo',
      uncertainties: [],
      sources: [],
      toolCalls: [],
    },
    {
      id: 'answer',
      role: 'assistant',
      status: 'completed',
      content: '**bar** ![foo](https://example.com/foo.png)',
      certainty: 'tentative',
      uncertainties: ['No causal test was performed.'],
      sources: [
        {
          id: 'run:foo',
          kind: 'run',
          title: 'foo',
          href: '/runs/foo?workspaceId=foo',
          data: { summary: 'bar' },
        },
      ],
      toolCalls: [{ name: 'getRun', status: 'completed' }],
    },
  ],
};

const settle = async () => {
  for (let count = 0; count < 20; count++) await Promise.resolve();
};

const mockHistoryDialog = (page: HTMLElement) => {
  const dialog = page.querySelector<HTMLDialogElement>('#conversation-history')!;

  Object.assign(dialog, {
    showModal: () => (dialog.open = true),
    close: () => (dialog.open = false),
  });

  return dialog;
};

it('sends a question, keeps the new conversation selectable and renders sources and uncertainty', async () => {
  const active = signal({ id: 'foo' });

  const api = {
    list: vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: 'foo', title: 'foo' }]),
    create: vi.fn().mockResolvedValue({ id: 'foo', title: 'New conversation' }),
    detail: vi.fn().mockResolvedValue(answer),
    send: vi.fn().mockResolvedValue(answer.messages[1]),
    watch: vi.fn().mockReturnValue(vi.fn()),
  };

  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: WorkspaceService, useValue: { active } },
      { provide: AssistantApi, useValue: api },
    ],
  });

  const fixture = TestBed.createComponent(AssistantPage);

  fixture.detectChanges();

  await settle();

  fixture.detectChanges();

  const page = fixture.nativeElement as HTMLElement;
  const textarea = page.querySelector('textarea')!;
  const history = mockHistoryDialog(page);
  const historyButton = page.querySelector<HTMLButtonElement>('.chat-header [aria-controls]')!;

  expect(history.open).toBe(false);
  expect(
    page.querySelector<HTMLButtonElement>('.chat-header [aria-label="New conversation"]')?.disabled,
  ).toBe(true);

  textarea.value = 'foo';
  textarea.dispatchEvent(new Event('input'));

  fixture.detectChanges();

  page.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();

  await settle();

  fixture.detectChanges();

  expect(api.send).toHaveBeenCalledWith('foo', 'foo', 'foo', expect.any(String));
  expect(page.textContent).toContain('A possible explanation, not a confirmed cause');
  expect(page.textContent).toContain('No causal test was performed.');
  expect(page.querySelectorAll('app-assistant-source')).toHaveLength(1);
  expect(page.querySelectorAll('img')).toHaveLength(0);

  historyButton.focus();
  historyButton.click();

  fixture.detectChanges();

  expect(history.open).toBe(true);
  expect(historyButton.getAttribute('aria-expanded')).toBe('true');
  expect(history.querySelector('.conversation-title')?.textContent?.trim()).toBe('foo');

  history.dispatchEvent(new Event('cancel', { cancelable: true }));

  fixture.detectChanges();

  expect(history.open).toBe(false);
  expect(document.activeElement).toBe(historyButton);

  fixture.destroy();
});

it('does not display an old workspace conversation after selection changes', async () => {
  const active = signal({ id: 'foo' });

  let resolve!: (value: ConversationDetail) => void;

  const detail = new Promise<ConversationDetail>((done) => {
    resolve = done;
  });

  const api = {
    list: vi.fn().mockResolvedValue([{ id: 'foo', title: 'foo' }]),
    detail: vi.fn().mockReturnValue(detail),
  };

  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: WorkspaceService, useValue: { active } },
      { provide: AssistantApi, useValue: api },
    ],
  });

  const fixture = TestBed.createComponent(AssistantPage);

  fixture.detectChanges();

  await settle();

  fixture.detectChanges();

  const history = mockHistoryDialog(fixture.nativeElement);

  fixture.nativeElement.querySelector('.chat-header [aria-controls]').click();
  fixture.detectChanges();

  const conversation = fixture.nativeElement.querySelector(
    '.conversation-title',
  ) as HTMLButtonElement;

  conversation.click();
  fixture.detectChanges();

  expect(history.open).toBe(false);

  active.set({ id: 'bar' });
  fixture.detectChanges();

  await settle();

  resolve(answer);

  await settle();

  fixture.detectChanges();

  expect(api.list).toHaveBeenCalledWith('bar');
  expect(fixture.nativeElement.querySelector('app-assistant-message')).toBeNull();

  fixture.destroy();
});

it('supports multiline input, keyboard submission and stopping without exposing audit metrics', async () => {
  const { AssistantComposer } = await import('./assistant-composer');

  const fixture = TestBed.createComponent(AssistantComposer);

  const submitted = vi.fn();
  const stopped = vi.fn();

  fixture.componentInstance.submitted.subscribe(submitted);
  fixture.componentInstance.stopped.subscribe(stopped);
  fixture.componentInstance.value.set('foo');
  fixture.detectChanges();

  await settle();

  const field = fixture.nativeElement.querySelector('textarea') as HTMLTextAreaElement;

  field.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }),
  );

  expect(submitted).not.toHaveBeenCalled();

  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  expect(submitted).toHaveBeenCalledWith('foo');

  fixture.componentRef.setInput('busy', true);
  fixture.detectChanges();

  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

  expect(submitted).toHaveBeenCalledTimes(1);

  fixture.nativeElement.querySelector('[aria-label="Stop response"]').click();

  expect(stopped).toHaveBeenCalledTimes(1);

  fixture.destroy();
});
