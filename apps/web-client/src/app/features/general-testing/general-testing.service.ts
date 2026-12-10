import { inject, Injectable } from '@angular/core';
import { WorkspaceService } from '../workspace/workspace.service';
import { GeneralTask, GeneralTestDetail, TestSchedule } from './general-testing.models';

@Injectable({ providedIn: 'root' })
export class GeneralTestingApi {
  private readonly workspaces = inject(WorkspaceService);

  schedules(id: string) {
    return this.workspaces.request<TestSchedule[]>('GET', `/workspaces/${id}/test-schedules`);
  }

  save(
    id: string,
    body: Omit<TestSchedule, 'id' | 'nextRunAt' | 'lastError'>,
    scheduleId?: string,
  ) {
    return this.workspaces.request<TestSchedule>(
      scheduleId ? 'PATCH' : 'POST',
      `/workspaces/${id}/test-schedules${scheduleId ? '/' + scheduleId : ''}`,
      body,
    );
  }

  remove(id: string, scheduleId: string) {
    return this.workspaces.request<void>(
      'DELETE',
      `/workspaces/${id}/test-schedules/${scheduleId}`,
    );
  }

  list(id: string) {
    return this.workspaces.request<GeneralTask[]>('GET', `/workspaces/${id}/general-tests`);
  }

  runNow(id: string, environmentId: string, instructions: string) {
    return this.workspaces.request<GeneralTask>('POST', `/workspaces/${id}/general-tests`, {
      environmentId,
      instructions,
    });
  }

  detail(id: string, taskId: string) {
    return this.workspaces.request<GeneralTestDetail>(
      'GET',
      `/workspaces/${id}/general-tests/${taskId}`,
    );
  }

  cancel(id: string, taskId: string) {
    return this.workspaces.request<void>(
      'POST',
      `/workspaces/${id}/general-tests/${taskId}/cancel`,
      {},
    );
  }

  decide(
    id: string,
    taskId: string,
    candidateId: string,
    body: { accept: boolean; title: string; description: string },
  ) {
    return this.workspaces.request(
      'PATCH',
      `/workspaces/${id}/general-tests/${taskId}/candidates/${candidateId}`,
      body,
    );
  }
}
