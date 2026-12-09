import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Locks for two screen fixes found by looking at the live pages (2026-12-10).
// Both are colour / stacking only, so a source check is the smallest thing that fails if they are undone.
const read = (p: string) => readFileSync(resolve(__dirname, '../..', p), 'utf-8');

describe('screen readability locks (2026-12-10)', () => {
  it('planner step 2: helper copy is 90% white, only inside the destination stage', () => {
    // 68% white measured 3.63:1 on the bright cloud poster (needs 4.5:1). 90% measures about 5.0:1.
    const css = read('src/styles/editorial-planner.css').replace(/\r\n/g, '\n');
    const start = css.indexOf('Step 2 text contrast (2026-12-10)');
    expect(start).toBeGreaterThan(-1);
    const block = css.slice(start, start + 2400);
    // Selector, the must-visit exclusion (PR #1555 keeps its own colours) and the 90% value as one string:
    // the 90% declaration alone also appears in the phone rule below, so checking it apart would not lock this rule.
    expect(block).toContain(
      '.ec-planner .wizard-stage.wizard-stage--dest :is(p.text-xs, .wizard-pick-grid p, p.text-\\[11px\\]).text-ec-ink-3:where(:not([data-testid="wizard-link-places"] *)) {\n  color: color-mix(in srgb, var(--ec-text-primary) 90%, transparent);',
    );
    // "(optional)" follows its label instead of staying at 68%.
    expect(block).toContain(
      '.ec-planner .wizard-stage.wizard-stage--dest p.text-sm.font-medium.text-ec-ink-3 > span.text-ec-ink-3 { color: inherit; }',
    );
    // Phone-only rules: group labels 90%, Quick Start summary full white. Each is locked with its own selector,
    // because the 90% declaration alone appears twice in the block.
    const phone = block.slice(block.indexOf('@media (max-width: 767.98px)'));
    expect(phone).toContain(
      '.ec-planner .wizard-stage.wizard-stage--dest p.text-sm.font-medium.text-ec-ink-3 {\n    color: color-mix(in srgb, var(--ec-text-primary) 90%, transparent);',
    );
    expect(phone).toContain(
      '.ec-planner .wizard-stage.wizard-stage--dest .wizard-quick-start__summary { color: var(--ec-text-primary); }',
    );
  });

  it('charter: the step panel is raised so the address dropdown is not covered by the disabled Next button', () => {
    // The panel is a stacking context (backdrop-blur). Without a z-index the nav row after it painted on top
    // of the dropdown whenever Next was disabled (opacity < 1).
    const tsx = read('src/components/charter/CharterWizard.tsx');
    expect(tsx).toMatch(/className="charter-funnel-step-panel relative z-10 /);
  });
});
