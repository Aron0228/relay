import { Component, input, output, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AppButton } from '../../shared/app-button';
import { IssueCandidate } from './general-testing.models';

@Component({
  selector: 'app-issue-candidate-card',
  imports: [FormsModule, RouterLink, AppButton],
  template: `
    <article>
      <header>
        <h3>{{ candidate().title }}</h3>
        <span>{{ candidate().verificationStatus }} · {{ candidate().decision }}</span>
      </header>
      <p>{{ candidate().description }}</p>
      <ol>
        @for (step of candidate().details.steps; track $index) {
          <li>{{ step.action }}</li>
        }
      </ol>
      <div class="behavior">
        <section>
          <h4>Expected behavior</h4>
          <p>{{ candidate().details.expectedBehavior }}</p>
        </section>
        <section>
          <h4>Observed behavior</h4>
          <p>{{ candidate().details.actualBehavior }}</p>
        </section>
      </div>
      <nav>
        <a [routerLink]="['/runs', candidate().sourceRunId]">Source observations and recording</a>
        @if (candidate().verificationRunId) {
          <a [routerLink]="['/runs', candidate().verificationRunId]">Independent verification</a>
        }
      </nav>
      @if (candidate().githubUrl) {
        <a [href]="candidate().githubUrl" target="_blank" rel="noopener noreferrer"
          >View issue on GitHub</a
        >
      } @else if (candidate().decision === 'approved') {
        <p>GitHub publication: {{ candidate().publicationStatus }}</p>
      }
      @if (candidate().publicationError) {
        <p class="error" role="alert">{{ candidate().publicationError }}</p>
      }
      @if (admin() && candidate().decision === 'pending') {
        <label>Issue title<input [(ngModel)]="title" maxlength="200" /></label>
        <label
          >Description<textarea [(ngModel)]="description" rows="3" maxlength="12000"></textarea>
        </label>
        <div class="actions">
          <button
            appButton
            [disabled]="
              busy() ||
              !complete() ||
              candidate().verificationStatus !== 'confirmed' ||
              !title.trim() ||
              !description.trim()
            "
            (click)="decision.emit({ accept: true, title, description })"
          >
            Approve and publish to GitHub
          </button>
          <button
            appButton
            [disabled]="busy()"
            (click)="decision.emit({ accept: false, title, description })"
          >
            Reject
          </button>
        </div>
        @if (!complete() || candidate().verificationStatus !== 'confirmed') {
          <p>Publication requires a completed test and independent confirmation.</p>
        }
      }
    </article>
  `,
  styles: `
    article {
      display: grid;
      gap: 18px;
      padding: 24px;
      border: 1px solid var(--color-border);
      border-radius: 12px;
      background: var(--color-content);
    }
    header,
    .actions,
    nav {
      display: flex;
      gap: 16px;
      align-items: center;
      flex-wrap: wrap;
    }
    header {
      justify-content: space-between;
    }
    h3,
    h4,
    p {
      margin: 0;
    }
    p {
      line-height: 1.6;
      white-space: pre-wrap;
    }
    header span {
      color: var(--color-muted);
    }
    label {
      display: grid;
      gap: 8px;
    }
    input,
    textarea {
      background: var(--color-surface);
      color: var(--color-text);
      padding: 12px;
      border: 1px solid var(--color-border);
      border-radius: 8px;
      font: inherit;
      width: 100%;
    }
    .behavior {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 24px;
    }
    h4 {
      margin-bottom: 8px;
    }
    .error {
      color: var(--color-error);
    }
  `,
})
export class IssueCandidateCard implements OnInit {
  readonly candidate = input.required<IssueCandidate>();
  readonly admin = input(false);
  readonly busy = input(false);
  readonly complete = input(false);
  readonly decision = output<{ accept: boolean; title: string; description: string }>();

  protected title = '';
  protected description = '';

  ngOnInit() {
    this.title = this.candidate().title;

    this.description = this.candidate().description;
  }
}
