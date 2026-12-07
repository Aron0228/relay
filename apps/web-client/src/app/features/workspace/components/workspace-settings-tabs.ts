import { SegmentedControl } from '../../../shared/segmented-control';
import {
  LucideSettings,
  LucideIconInput,
  LucideUsers,
  LucideGlobe,
  LucideGitFork,
  LucideBookOpen,
  LucideFlaskConical,
} from '@lucide/angular';
import { Component, input, output } from '@angular/core';

export const WORKSPACE_SETTINGS_TAB = {
  General: 'general',
  Members: 'members',
  Environments: 'environments',
  Github: 'github',
  Knowledge: 'knowledge',
  Testing: 'testing',
} as const;

export type WorkspaceSettingsTab =
  (typeof WORKSPACE_SETTINGS_TAB)[keyof typeof WORKSPACE_SETTINGS_TAB];

export const WORKSPACE_SETTINGS_GROUPS: readonly {
  label: string;
  items: readonly { id: WorkspaceSettingsTab; label: string; icon: LucideIconInput }[];
}[] = [
  {
    label: 'Workspace',
    items: [
      { id: WORKSPACE_SETTINGS_TAB.General, label: 'General', icon: LucideSettings },
      { id: WORKSPACE_SETTINGS_TAB.Members, label: 'Members', icon: LucideUsers },
    ],
  },
  {
    label: 'Configuration',
    items: [
      { id: WORKSPACE_SETTINGS_TAB.Environments, label: 'Environments', icon: LucideGlobe },
      { id: WORKSPACE_SETTINGS_TAB.Github, label: 'GitHub', icon: LucideGitFork },
    ],
  },
  {
    label: 'Intelligence',
    items: [
      { id: WORKSPACE_SETTINGS_TAB.Knowledge, label: 'Knowledge', icon: LucideBookOpen },
      { id: WORKSPACE_SETTINGS_TAB.Testing, label: 'Testing', icon: LucideFlaskConical },
    ],
  },
];

@Component({
  selector: 'app-workspace-settings-tabs',
  imports: [SegmentedControl],
  template:
    '<app-segmented-control label="Workspace settings" [tabs]="true" idPrefix="workspace-settings" [items]="tabs" [selected]="selected()" (changed)="select($event)" />',
})
export class WorkspaceSettingsTabs {
  readonly selected = input.required<WorkspaceSettingsTab>();
  readonly changed = output<WorkspaceSettingsTab>();

  protected readonly tabs = WORKSPACE_SETTINGS_GROUPS.flatMap((group) => group.items);

  protected select(value: string) {
    this.changed.emit(value as WorkspaceSettingsTab);
  }
}
