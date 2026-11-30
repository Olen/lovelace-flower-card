import { describe, it, expect, vi } from 'vitest';
import { render } from 'lit';
import { renderSnoozeMenu } from '../src/care/row-actions';
import { CareRow, Clock } from '../src/care/model';

const clock: Clock = { now: new Date('2026-11-23T12:00:00+01:00'), timeZone: 'Europe/Oslo' };

const watering: CareRow = {
  key: 'water',
  alert: null,
  status: { kind: 'due_today' },
  lastDone: null,
  intervalDays: null,
  texts: [],
  done: null,
  snooze: { items: [{ uid: 'a', due: '2026-11-23' }], due: '2026-11-23' },
  progress: null,
  reading: null,
};

function openMenu(snoozeUntil: (date: string) => void): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const handlers = { snooze: vi.fn(), snoozeUntil, skip: vi.fn() };
  render(renderSnoozeMenu({ language: 'en' }, watering, true, clock, handlers), container);
  return container;
}

describe('snooze menu date field', () => {
  it('snoozes to the picked date when Set is pressed', () => {
    const snoozeUntil = vi.fn();
    const menu = openMenu(snoozeUntil);
    menu.querySelector<HTMLInputElement>('input[type="date"]')!.value = '2026-11-30';

    menu.querySelector<HTMLElement>('.care-snooze-date ha-button')!.click();

    expect(snoozeUntil).toHaveBeenCalledWith('2026-11-30');
    menu.remove();
  });

  it('does nothing while no date is picked', () => {
    const snoozeUntil = vi.fn();
    const menu = openMenu(snoozeUntil);

    menu.querySelector<HTMLElement>('.care-snooze-date ha-button')!.click();

    expect(snoozeUntil).not.toHaveBeenCalled();
    menu.remove();
  });
});
