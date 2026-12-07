import { Component, input } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { AssistantSource, MetricGroup } from './assistant.models';

@Component({
  selector: 'app-assistant-source',
  imports: [DatePipe, DecimalPipe],
  template: `
    <details>
      <summary>
        {{ source().title }} <span>{{ source().kind }}</span>
      </summary>
      <div class="evidence">
        @if (source().kind === 'metrics') {
          <p class="muted">
            {{ date('since') | date: 'medium' }} –
            {{ date('until') | date: 'medium' }}
          </p>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Stage</th>
                  <th>Status</th>
                  <th>Runs</th>
                  <th>Failed tool calls</th>
                  <th>Tokens</th>
                </tr>
              </thead>
              <tbody>
                @for (group of groups(); track $index) {
                  <tr>
                    <td>{{ group.stage || 'Standalone' }}</td>
                    <td>{{ group.status }}</td>
                    <td>{{ group.runs }}</td>
                    <td>{{ group.failedToolCalls }}</td>
                    <td>{{ group.inputTokens + group.outputTokens | number }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          <p class="muted">
            Run-level counts; one investigation can contain several runs. These values do not
            measure accuracy.
          </p>
        } @else {
          @if (text()) {
            <p class="excerpt">{{ text() }}</p>
          }
          @if (source().data['verificationStatus']) {
            <p>
              Verification: {{ source().data['verificationStatus'] }} · Version
              {{ source().data['version'] }}
            </p>
          }
          @if (source().data['scopeOrigin']) {
            <p class="muted">{{ source().data['scopeOrigin'] }}{{ source().data['scopePath'] }}</p>
          }
          @if (source().kind === 'guide') {
            <ul>
              @for (item of guideItems(); track $index) {
                <li>{{ item }}</li>
              }
            </ul>
          }
        }
        @if (source().data['truncated']) {
          <p class="muted">This is an excerpt. Open the run for the full saved observations.</p>
        }
        @if (source().href) {
          <a [href]="source().href" target="_blank" rel="noopener noreferrer">Open source run</a>
        }
      </div>
    </details>
  `,
  styles: `
    details {
      border: 0;
      border-radius: 10px;
      overflow: hidden;
    }
    summary {
      padding: 8px 0;
      cursor: pointer;
      overflow-wrap: anywhere;
    }
    summary:hover {
      background: var(--color-selected);
    }
    summary span {
      color: var(--color-muted);
      font-size: 12px;
      margin-left: 10px;
    }
    .evidence {
      display: grid;
      gap: 12px;
      padding: 8px 0 14px;
      font-size: 13px;
    }
    p {
      margin: 0;
      line-height: 1.6;
    }
    .muted {
      color: var(--color-muted);
    }
    .excerpt {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .table-wrap {
      overflow: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: 8px;
      text-align: left;
      border-bottom: 1px solid var(--color-border);
      white-space: nowrap;
    }
    a {
      color: var(--color-primary);
    }
  `,
})
export class AssistantSourceCard {
  readonly source = input.required<AssistantSource>();

  protected guideItems() {
    const data = this.source().data;

    return [
      ...((data['workflows'] as string[]) ?? []),
      ...((data['limitations'] as string[]) ?? []),
    ];
  }
  protected date(key: string) {
    return this.source().data[key] as string;
  }
  protected groups() {
    return (this.source().data['groups'] as MetricGroup[] | undefined) ?? [];
  }
  protected text() {
    const data = this.source().data;

    return String(
      data['summary'] ??
        data['text'] ??
        data['content'] ??
        data['name'] ??
        (data['result'] as { summary?: string } | undefined)?.summary ??
        '',
    );
  }
}
