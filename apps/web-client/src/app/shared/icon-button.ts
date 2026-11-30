import { Component } from '@angular/core';

@Component({
  // eslint-disable-next-line @angular-eslint/component-selector -- Preserve native keyboard and button semantics.
  selector: 'button[appIconButton]',
  template: '<ng-content />',
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      width: 34px;
      height: 34px;
      border: 0;
      border-radius: 8px;
      padding: 0;
      color: var(--color-muted);
      background: transparent;
      cursor: pointer;
    }
    :host:hover {
      color: var(--color-text);
      background: var(--color-selected);
    }
    :host:focus-visible {
      outline: 2px solid var(--color-focus);
      outline-offset: 2px;
    }
    :host:disabled {
      opacity: 0.4;
      cursor: default;
    }
    :host svg {
      display: block;
    }
  `,
})
export class IconButton {}
