import {
  LucideDynamicIcon,
  LucideTextAlignStart,
  LucideSparkle,
  LucideSettings,
  LucideBot,
  LucidePlay,
  LucideCircleDot,
  LucideGitPullRequest,
  LucidePanelLeft,
  LucideSearch,
  LucideMenu,
  LucideX,
  LucideArrowLeft,
} from '@lucide/angular';
import {
  Component,
  ElementRef,
  TemplateRef,
  Injector,
  afterNextRender,
  viewChild,
  computed,
  inject,
  signal,
} from '@angular/core';

import { NgTemplateOutlet } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, firstValueFrom } from 'rxjs';
import { WorkspaceService } from './workspace.service';
import { WorkspacePicker } from './components/workspace-picker';
import { SessionService } from '../auth/session.service';

interface WorkspacePage {
  mobileHeaderTitle?: () => string | null;
  mobileHeaderBackLabel?: string;
  mobileHeaderBack?: () => void;
  mobileHeaderActions?: () => TemplateRef<unknown> | undefined;
}

const NAVIGATION = [
  {
    label: 'Workspace',
    items: [
      { name: 'Overview', path: '/overview', icon: LucideTextAlignStart },
      { name: 'Assistant', path: '/assistant', icon: LucideSparkle },
      { name: 'Workspace Settings', path: '/workspace-settings', icon: LucideSettings },
    ],
  },
  {
    label: 'Testing',
    items: [
      { name: 'Workers', path: '/workers', icon: LucideBot },
      { name: 'Runs', path: '/runs', icon: LucidePlay },
      { name: 'Issues', path: '/issues', icon: LucideCircleDot },
      { name: 'Pull Requests', path: '/pull-requests', icon: LucideGitPullRequest },
    ],
  },
] as const;

@Component({
  imports: [LucideDynamicIcon, RouterLink, RouterOutlet, WorkspacePicker, NgTemplateOutlet],
  selector: 'app-workspace-shell',
  templateUrl: './workspace-shell.html',
  styleUrl: './workspace-shell.css',
})
export class WorkspaceShell {
  protected readonly icons = {
    menu: LucideMenu,
    search: LucideSearch,
    panelLeft: LucidePanelLeft,
    close: LucideX,
    back: LucideArrowLeft,
  };

  protected readonly workspaces = inject(WorkspaceService);

  constructor() {
    void this.workspaces.ensureLoaded();
  }

  private readonly sessions = inject(SessionService);
  private readonly router = inject(Router);
  private readonly navigationEnd = toSignal(
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd)),
  );

  protected readonly profile = this.sessions.profile;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly collapsed = signal(false);
  protected readonly page = signal<WorkspacePage | null>(null);

  private readonly injector = inject(Injector);

  protected readonly mobileOpen = signal(false);
  protected readonly searching = signal(false);
  protected readonly query = signal('');

  private readonly routeData = computed(() => {
    this.navigationEnd();

    let route = this.router.routerState.snapshot.root;

    while (route.firstChild) route = route.firstChild;

    return route.data;
  });

  protected readonly selected = computed(() => String(this.routeData()['pageTitle'] ?? 'Overview'));
  protected readonly inspector = computed(() => this.routeData()['inspector'] === true);
  protected readonly accountOpen = signal(false);
  protected readonly name = computed(() => String(this.profile()?.['name'] || 'GitHub account'));
  protected readonly email = computed(() =>
    String(this.profile()?.['email'] || 'Signed in with GitHub'),
  );
  protected readonly groups = computed(() =>
    NAVIGATION.map((group) => ({
      label: group.label,
      items: group.items.filter((item) =>
        item.name.toLowerCase().includes(this.query().toLowerCase()),
      ),
    })),
  );

  private readonly sidebar = viewChild.required<ElementRef<HTMLElement>>('sidebar');
  private readonly menuToggle = viewChild<ElementRef<HTMLButtonElement>>('menuToggle');

  protected activatePage(page: unknown): void {
    this.page.set(page as WorkspacePage);
  }

  protected openMenu(): void {
    this.mobileOpen.set(true);

    afterNextRender(
      () => {
        if (this.mobileOpen()) this.sidebar().nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  protected closeMenu(): void {
    this.mobileOpen.set(false);

    afterNextRender(
      () => {
        if (!this.mobileOpen()) this.menuToggle()?.nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  protected menuKey(event: KeyboardEvent): void {
    if (!this.mobileOpen()) return;

    if (event.key === 'Escape') {
      event.preventDefault();

      this.closeMenu();
    }

    if (event.key === 'Tab') {
      const controls = this.sidebar().nativeElement.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input',
      );
      const visible = [...controls].filter((control) => control.getClientRects().length > 0);
      const first = visible[0];
      const last = visible[visible.length - 1];
      const focused = document.activeElement;

      if (event.shiftKey && (focused === first || focused === this.sidebar().nativeElement)) {
        event.preventDefault();

        last?.focus();
      } else if (!event.shiftKey && focused === last) {
        event.preventDefault();

        first?.focus();
      }
    }
  }

  protected toggleSidebar(): void {
    this.collapsed.update((value) => !value);
  }

  protected toggleAccount(): void {
    this.accountOpen.update((value) => !value);
  }

  protected select(): void {
    if (this.mobileOpen()) this.closeMenu();
  }

  protected async logout(): Promise<void> {
    this.busy.set(true);
    this.error.set('');

    try {
      await firstValueFrom(this.sessions.logout());

      this.sessions.clear();
      this.workspaces.clear();
      this.sessions.error.set('');

      await this.router.navigateByUrl('/auth/login', { replaceUrl: true });
    } catch {
      this.error.set('Could not sign out. Please try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected search(): void {
    this.collapsed.set(false);
    this.searching.update((value) => !value);

    this.query.set('');
  }
}
