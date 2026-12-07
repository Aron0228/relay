import { Component, input, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MarkdownContent } from '../../../shared/markdown-content';
import { ContentStack } from '../../../shared/layout';
import { AssistantSourceCard } from '../../assistant/assistant-source';
import { DashboardInsight } from '../dashboard.models';

@Component({
  selector: 'app-dashboard-insight',
  imports: [DatePipe, MarkdownContent, ContentStack, AssistantSourceCard],
  templateUrl: './dashboard-insight.html',
  styleUrl: './dashboard-insight.css',
})
export class DashboardInsightCard {
  readonly insight = input.required<DashboardInsight>();
  readonly environmentName = input.required<string>();
  readonly admin = input(false);
  readonly baseUrl = input.required<string>();
  readonly review = output<DashboardInsight>();
}
