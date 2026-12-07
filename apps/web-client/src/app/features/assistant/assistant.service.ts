import { inject, Injectable } from '@angular/core';
import { WorkspaceService } from '../workspace/workspace.service';
declare const API_BASE_URL: string;
import { AssistantMessage, Conversation, ConversationDetail } from './assistant.models';

@Injectable({ providedIn: 'root' })
export class AssistantApi {
  private readonly workspaces = inject(WorkspaceService);

  list(workspaceId: string) {
    return this.workspaces.request<Conversation[]>(
      'GET',
      `/workspaces/${workspaceId}/assistant/conversations`,
    );
  }

  create(workspaceId: string) {
    return this.workspaces.request<Conversation>(
      'POST',
      `/workspaces/${workspaceId}/assistant/conversations`,
      {},
    );
  }

  detail(workspaceId: string, id: string) {
    return this.workspaces.request<ConversationDetail>(
      'GET',
      `/workspaces/${workspaceId}/assistant/conversations/${id}`,
    );
  }

  send(workspaceId: string, id: string, content: string, requestId: string) {
    return this.workspaces.request<AssistantMessage>(
      'POST',
      `/workspaces/${workspaceId}/assistant/conversations/${id}/messages`,
      { content, requestId },
    );
  }

  stop(workspaceId: string, id: string) {
    return this.workspaces.request<void>(
      'POST',
      `/workspaces/${workspaceId}/assistant/conversations/${id}/stop`,
      {},
    );
  }

  rename(workspaceId: string, id: string, title: string) {
    return this.workspaces.request<void>(
      'PATCH',
      `/workspaces/${workspaceId}/assistant/conversations/${id}`,
      { title },
    );
  }

  remove(workspaceId: string, id: string) {
    return this.workspaces.request<void>(
      'DELETE',
      `/workspaces/${workspaceId}/assistant/conversations/${id}`,
    );
  }

  watch(
    workspaceId: string,
    id: string,
    receive: (message: AssistantMessage) => void,
    disconnected: () => void,
  ) {
    const source = new EventSource(
      `${API_BASE_URL}/workspaces/${workspaceId}/assistant/conversations/${id}/activity`,
      { withCredentials: true },
    );

    source.onmessage = (event) => {
      try {
        receive(JSON.parse(event.data));
      } catch {
        disconnected();
      }
    };

    source.addEventListener('unavailable', () => {
      source.close();
      disconnected();
    });

    source.onerror = () => disconnected();

    return () => source.close();
  }
}
