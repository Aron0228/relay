import { Location } from '@angular/common';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { WorkspaceManager } from '../workspace/components/workspace-manager';
import {
  WORKSPACE_SETTINGS_GROUPS,
  WorkspaceSettingsTab,
} from '../workspace/components/workspace-settings-tabs';

@Component({
  selector: 'app-workspace-settings',
  imports: [WorkspaceManager],
  template: `
    <app-workspace-manager
      [settings]="true"
      [mobile]="mobile()"
      [mobileSection]="section()?.id ?? null"
      (sectionOpened)="openSection($event)"
    />
  `,
  host: { '(window:resize)': 'resized()' },
})
export class WorkspaceSettingsPage {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly params = toSignal(this.route.queryParamMap);

  protected readonly mobile = signal(globalThis.innerWidth <= 700);
  protected readonly section = computed(() => {
    const id = this.params()?.get('section');
    return WORKSPACE_SETTINGS_GROUPS.flatMap((group) => group.items).find((item) => item.id === id);
  });

  readonly mobileHeaderTitle = computed(() =>
    this.mobile() ? (this.section()?.label ?? null) : null,
  );
  readonly mobileHeaderBackLabel = 'Back to Workspace Settings';

  readonly mobileHeaderBack = () => {
    if (
      (this.location.getState() as { workspaceSettingsSection?: boolean } | null)
        ?.workspaceSettingsSection
    ) {
      this.location.back();
    } else {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { section: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  };

  constructor() {
    const injector = inject(Injector);
    const host = inject<ElementRef<HTMLElement>>(ElementRef);

    let current: WorkspaceSettingsTab | undefined;
    let landingScroll = 0;

    effect(() => {
      if (!this.mobile()) return;

      const next = this.section()?.id;

      if (next === current) return;

      const previous = current;

      if (!previous) landingScroll = globalThis.scrollY;

      current = next;

      afterNextRender(
        () => {
          if (next) {
            globalThis.scrollTo(0, 0);
          } else {
            globalThis.scrollTo(0, landingScroll);
            host.nativeElement
              .querySelector<HTMLElement>(`[data-settings-section="${previous}"]`)
              ?.focus({ preventScroll: true });
          }
        },
        { injector },
      );
    });
  }

  protected resized() {
    this.mobile.set(globalThis.innerWidth <= 700);
  }

  protected openSection(section: WorkspaceSettingsTab) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section },
      queryParamsHandling: 'merge',
      state: { workspaceSettingsSection: true },
    });
  }
}
