import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { WorkspaceService } from '../../workspace/workspace.service';
import { StartRun } from './start-run';

it('requires a choice between environments and queues the selected target on a shared host', async () => {
  const defaultUrl = 'https://test.example/';
  const selectedUrl = 'https://test.example/studio-enquiry';
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter([]),
      {
        provide: WorkspaceService,
        useValue: {
          active: () => ({ id: 'testing-workspace' }),
          environments: async () => [
            { id: 'default', name: 'Default', isDefault: true, baseUrl: defaultUrl },
            { id: 'studio', name: 'Fern Studio', baseUrl: selectedUrl },
          ],
        },
      },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(StartRun);
  fixture.detectChanges();

  const page = fixture.nativeElement as HTMLElement;
  const dialog = page.querySelector('dialog')!;
  Object.defineProperties(dialog, {
    showModal: { value: () => (dialog.open = true) },
    close: { value: () => (dialog.open = false) },
  });
  page.querySelector<HTMLButtonElement>('.open-panel')!.click();
  await fixture.whenStable();
  fixture.detectChanges();

  const prompt = dialog.querySelector('textarea')!;
  prompt.value = 'Check form validation';
  prompt.dispatchEvent(new Event('input'));
  fixture.detectChanges();

  const environment = dialog.querySelector('select')!;
  const start = dialog.querySelector<HTMLButtonElement>('button[type=submit]')!;
  expect(environment.value).toBe('');
  expect(start.disabled).toBe(true);

  environment.value = 'studio';
  environment.dispatchEvent(new Event('change'));
  fixture.detectChanges();
  expect(start.disabled).toBe(false);
  expect(dialog.textContent).toContain(selectedUrl);

  dialog
    .querySelector('form')!
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  const request = http.expectOne({ method: 'POST', url: '/api/runs/agent' });
  expect(request.request.body).toEqual({
    prompt: 'Check form validation',
    workspaceId: 'testing-workspace',
    environmentId: 'studio',
    targetUrl: selectedUrl,
  });
  request.flush({ id: 'studio-run' });
  await fixture.whenStable();

  expect(navigate).toHaveBeenCalledWith(['/workers', 'studio-run']);
  http.verify();
});
