import { Component, input, output, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SelectField } from '../../shared/select-field';
import { AppButton } from '../../shared/app-button';
import { Environment } from '../workspace/workspace.service';
import { TestSchedule } from './general-testing.models';

@Component({
  selector: 'app-schedule-form',
  imports: [FormsModule, SelectField, AppButton],
  template: `
    <form #form="ngForm" (ngSubmit)="form.valid && submitted.emit(data)">
      <label>Name<input name="name" [(ngModel)]="data.name" required maxlength="100" /></label>
      <label
        >Environment<app-select-field
          ><select name="environment" [(ngModel)]="data.environmentId" required>
            <option value="" disabled>Select an environment</option>
            @for (item of environments(); track item.id) {
              <option [value]="item.id">{{ item.name }}</option>
            }
          </select></app-select-field
        ></label
      >
      <label
        >Cron expression<input name="cron" [(ngModel)]="data.cron" required placeholder="0 2 * * *"
      /></label>
      <p>
        Five fields: minute, hour, day, month and weekday. For example, 0 2 * * * runs daily at
        02:00.
      </p>
      <label
        >Timezone<input
          name="timezone"
          [(ngModel)]="data.timezone"
          required
          placeholder="Europe/Budapest"
      /></label>
      <label
        >Test instructions<textarea
          name="instructions"
          [(ngModel)]="data.instructions"
          required
          maxlength="4000"
          rows="5"
        ></textarea>
      </label>
      <label class="check"
        ><input type="checkbox" name="enabled" [(ngModel)]="data.enabled" />Enabled</label
      >
      <p>
        Choose a quiet time. Tests share the workspace's worker capacity. The environment needs a
        concrete URL and a connected repository.
      </p>
      <button appButton type="submit" [disabled]="busy() || !form.valid">Save schedule</button>
    </form>
  `,
  styles: `
    form {
      display: grid;
      gap: 20px;
    }
    label {
      display: grid;
      gap: 8px;
    }
    input,
    textarea {
      width: 100%;
      padding: 12px;
      background: var(--color-content);
      color: var(--color-text);
      border: 1px solid var(--color-border);
      border-radius: 8px;
      font: inherit;
    }
    p {
      margin: 0;
      color: var(--color-muted);
      line-height: 1.5;
    }
    .check {
      display: flex;
      align-items: center;
    }
    .check input {
      width: auto;
    }
  `,
})
export class ScheduleForm implements OnInit {
  readonly environments = input.required<Environment[]>();
  readonly schedule = input<TestSchedule | null>(null);
  readonly busy = input(false);
  readonly submitted = output<Omit<TestSchedule, 'id' | 'nextRunAt' | 'lastError'>>();

  protected data = {
    name: '',
    environmentId: '',
    cron: '0 2 * * *',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    instructions: '',
    enabled: true,
  };

  ngOnInit() {
    const item = this.schedule();

    if (item)
      this.data = {
        name: item.name,
        environmentId: item.environmentId,
        cron: item.cron,
        timezone: item.timezone,
        instructions: item.instructions,
        enabled: item.enabled,
      };
  }
}
