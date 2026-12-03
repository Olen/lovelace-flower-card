import { afterEach, beforeEach, describe, expect, it, Mock, vi } from 'vitest';
import { ReactiveController, ReactiveControllerHost } from 'lit';
import {
  CareHass,
  careClock,
  careStatusText,
  CareTasksController,
  completeCareRow,
  ConfirmDoneDialog,
  MidnightRefresh,
  PLANT_INFO_INTERVAL_MS,
  PlantInfoCache,
  plantInfoCache,
  pressCareDone,
  skipCareRow,
  snoozeCareRow,
  snoozeCareRowUntil,
  TodoSubscriptions,
} from '../src/care/controller';
import { CareRow, Clock, TodoItem } from '../src/care/model';
import { HomeAssistantEntity } from '../src/types/flower-card-types';

const LIST = 'todo.plant_care';
const PLANT = 'plant.monstera';
const HOUR = 3600000;

interface FakeSubscription {
  message: Record<string, unknown>;
  callback: (message: { items: TodoItem[] }) => void;
  resolve: () => void;
  reject: (err: Error) => void;
  unsubscribe: Mock<() => void>;
}

interface FakeHass extends CareHass {
  subscriptions: FakeSubscription[];
  callService: Mock<CareHass['callService']>;
  // Every callWS lands here; a generic method cannot be a Mock itself
  ws: Mock<(message: { type: string }) => Promise<unknown>>;
}

function fakeHass(timeZone = 'Europe/Oslo'): FakeHass {
  const subscriptions: FakeSubscription[] = [];
  const subscribeMessage = (callback: (message: { items: TodoItem[] }) => void, message: Record<string, unknown>) =>
    new Promise<() => void>((resolve, reject) => {
      const unsubscribe = vi.fn<() => void>();
      subscriptions.push({ message, callback, resolve: () => resolve(unsubscribe), reject, unsubscribe });
    });
  const ws = vi.fn<(message: { type: string }) => Promise<unknown>>();
  return {
    config: { time_zone: timeZone },
    language: 'en-GB',
    states: {},
    services: { plant: { mark_cared: {} } },
    connection: { subscribeMessage: subscribeMessage as CareHass['connection']['subscribeMessage'] },
    callService: vi.fn<CareHass['callService']>(() => Promise.resolve()),
    callWS: <Result>(message: { type: string }) => ws(message) as Promise<Result>,
    ws,
    subscriptions,
  };
}

interface FakeHost extends ReactiveControllerHost {
  isConnected: boolean;
  addController: Mock<(controller: ReactiveController) => void>;
  removeController: Mock<(controller: ReactiveController) => void>;
  requestUpdate: Mock<() => void>;
}

function fakeHost(): FakeHost {
  return {
    isConnected: true,
    addController: vi.fn<(controller: ReactiveController) => void>(),
    removeController: vi.fn<(controller: ReactiveController) => void>(),
    requestUpdate: vi.fn<() => void>(),
    updateComplete: Promise.resolve(true),
  };
}

/** Lets the pending promise callbacks run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
}

function item(uid: string, due?: string): TodoItem {
  return { uid, summary: 'Water Monstera', status: 'needs_action', due, description: `${PLANT} · water` };
}

function waterRow(overrides: Partial<CareRow> = {}): CareRow {
  return {
    key: 'water',
    alert: null,
    status: { kind: 'due_today' },
    lastDone: null,
    intervalDays: 7,
    texts: [],
    done: { uids: ['a', 'b'], emphasis: 'solid', sensor: false },
    snooze: { items: [{ uid: 'a', due: '2026-11-23' }, { uid: 'b', due: '2026-11-23' }], due: '2026-11-23' },
    progress: null,
    reading: null,
    ...overrides,
  };
}

let warn: Mock<typeof console.warn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  vi.useRealTimers();
});

describe('TodoSubscriptions', () => {
  const open: TodoSubscriptions[] = [];

  function subscriptions(name: string, onChange = vi.fn<() => void>()): { todo: TodoSubscriptions; onChange: Mock<() => void> } {
    const todo = new TodoSubscriptions(name, onChange);
    open.push(todo);
    return { todo, onChange };
  }

  afterEach(() => {
    for (const todo of open.splice(0)) {
      todo.close();
    }
  });

  it('shares one subscription per list between cards and gives both the items', () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    const b = subscriptions('B');
    a.todo.sync(hass, new Set([LIST]));
    b.todo.sync(hass, new Set([LIST]));

    expect(hass.subscriptions).toHaveLength(1);
    expect(hass.subscriptions[0].message).toEqual({ type: 'todo/item/subscribe', entity_id: LIST });

    hass.subscriptions[0].callback({ items: [item('x')] });
    expect(a.todo.items(LIST)).toEqual([item('x')]);
    expect(b.todo.items(LIST)).toEqual([item('x')]);
    expect(a.onChange).toHaveBeenCalledTimes(1);
    expect(b.onChange).toHaveBeenCalledTimes(1);
  });

  it('fetches the plant info again on a list change, not on the first message', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care: { todo_list: LIST } } });
    const listener = vi.fn();
    plantInfoCache.listen(PLANT, listener);
    try {
      plantInfoCache.refresh(hass, PLANT, 'A');
      await settle();
      subscriptions('A').todo.sync(hass, new Set([LIST]));
      hass.subscriptions[0].callback({ items: [item('x')] });
      expect(hass.ws).toHaveBeenCalledTimes(1);
      hass.subscriptions[0].callback({ items: [] });
      expect(hass.ws).toHaveBeenCalledTimes(2);
    } finally {
      plantInfoCache.unlisten(PLANT, listener);
    }
  });

  it('unsubscribes when the last card drops the list, and subscribes afresh afterwards', async () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    const b = subscriptions('B');
    a.todo.sync(hass, new Set([LIST]));
    b.todo.sync(hass, new Set([LIST]));
    const first = hass.subscriptions[0];
    first.resolve();
    first.callback({ items: [item('x')] });

    a.todo.close();
    await settle();
    expect(first.unsubscribe).not.toHaveBeenCalled();
    expect(b.todo.items(LIST)).toEqual([item('x')]);

    b.todo.close();
    await settle();
    expect(first.unsubscribe).toHaveBeenCalledTimes(1);
    expect(b.todo.items(LIST)).toEqual([]);

    a.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(2);
    expect(a.todo.items(LIST)).toEqual([]);
  });

  it('ignores a message that arrives after the list was dropped', async () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    a.todo.sync(hass, new Set([LIST]));
    const first = hass.subscriptions[0];
    first.resolve();
    a.todo.close();
    await settle();

    first.callback({ items: [item('late')] });
    expect(a.todo.items(LIST)).toEqual([]);
    expect(a.onChange).not.toHaveBeenCalled();
  });

  it('drops the lists a sync no longer wants and subscribes to the new ones', async () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    a.todo.sync(hass, new Set(['todo.one']));
    hass.subscriptions[0].resolve();

    a.todo.sync(hass, new Set(['todo.two']));
    await settle();
    expect(hass.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(hass.subscriptions.map((s) => s.message.entity_id)).toEqual(['todo.one', 'todo.two']);

    a.todo.sync(hass, new Set(['todo.two']));
    expect(hass.subscriptions).toHaveLength(2);
  });

  it('tries a failed subscription again on the next sync and warns once', async () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    a.todo.sync(hass, new Set([LIST]));
    hass.subscriptions[0].reject(new Error('CalDAV not ready'));
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(LIST);

    a.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(2);
    hass.subscriptions[1].reject(new Error('still not ready'));
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);

    a.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(3);
    hass.subscriptions[2].resolve();
    hass.subscriptions[2].callback({ items: [item('x')] });
    expect(a.todo.items(LIST)).toEqual([item('x')]);
    expect(a.onChange).toHaveBeenCalledTimes(1);
  });

  it('keeps every card listening when one card retries a failed subscription', async () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    const b = subscriptions('B');
    a.todo.sync(hass, new Set([LIST]));
    b.todo.sync(hass, new Set([LIST]));
    hass.subscriptions[0].reject(new Error('CalDAV not ready'));
    await settle();

    a.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(2);
    hass.subscriptions[1].resolve();
    hass.subscriptions[1].callback({ items: [item('x')] });
    expect(a.onChange).toHaveBeenCalledTimes(1);
    expect(b.onChange).toHaveBeenCalledTimes(1);
    expect(b.todo.items(LIST)).toEqual([item('x')]);

    b.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(2);
  });

  it('does not open a second subscription while the first is still pending', () => {
    const hass = fakeHass();
    const a = subscriptions('A');
    a.todo.sync(hass, new Set([LIST]));
    a.todo.sync(hass, new Set([LIST]));
    expect(hass.subscriptions).toHaveLength(1);
  });
});

describe('PlantInfoCache', () => {
  const result = { care: { todo_list: LIST } };

  it('fetches once a minute per plant however many cards ask', async () => {
    vi.useFakeTimers();
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result });
    const cache = new PlantInfoCache();
    const first = vi.fn();
    const second = vi.fn();
    cache.listen(PLANT, first);
    cache.listen(PLANT, second);
    cache.refresh(hass, PLANT, 'A');
    cache.refresh(hass, PLANT, 'B');
    await settle();

    expect(hass.ws).toHaveBeenCalledTimes(1);
    expect(hass.ws).toHaveBeenCalledWith({ type: 'plant/get_info', entity_id: PLANT });
    expect(first).toHaveBeenCalledWith({ result, failed: false });
    expect(second).toHaveBeenCalledWith({ result, failed: false });

    vi.advanceTimersByTime(PLANT_INFO_INTERVAL_MS + 1);
    cache.refresh(hass, PLANT, 'A');
    expect(hass.ws).toHaveBeenCalledTimes(2);
  });

  it('fetches nothing for a plant no card listens to', () => {
    const hass = fakeHass();
    const cache = new PlantInfoCache();
    cache.refresh(hass, PLANT, 'A');
    expect(hass.ws).not.toHaveBeenCalled();
  });

  it('gives a late listener the cached result at once', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result });
    const cache = new PlantInfoCache();
    cache.listen(PLANT, vi.fn());
    cache.refresh(hass, PLANT, 'A');
    await settle();

    const late = vi.fn();
    cache.listen(PLANT, late);
    expect(late).toHaveBeenCalledWith({ result, failed: false });
  });

  it('forgets a plant with its last listener', async () => {
    const hass = fakeHass();
    let answer: (reply: { result: Record<string, unknown> }) => void = () => undefined;
    hass.ws.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const cache = new PlantInfoCache();
    const listener = vi.fn();
    cache.listen(PLANT, listener);
    cache.refresh(hass, PLANT, 'A');
    cache.unlisten(PLANT, listener);
    answer({ result });
    await settle();
    expect(listener).not.toHaveBeenCalled();

    cache.listen(PLANT, listener);
    expect(listener).not.toHaveBeenCalled();
    cache.refresh(hass, PLANT, 'A');
    expect(hass.ws).toHaveBeenCalledTimes(2);
  });

  it('tells the listeners when a fetch fails and keeps the last result', async () => {
    vi.useFakeTimers();
    const hass = fakeHass();
    hass.ws.mockResolvedValueOnce({ result }).mockRejectedValueOnce(new Error('plant gone'));
    const cache = new PlantInfoCache();
    const listener = vi.fn();
    cache.listen(PLANT, listener);
    cache.refresh(hass, PLANT, 'A');
    await settle();
    vi.advanceTimersByTime(PLANT_INFO_INTERVAL_MS + 1);
    cache.refresh(hass, PLANT, 'A');
    await settle();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenLastCalledWith({ result, failed: true });
    const late = vi.fn();
    cache.listen(PLANT, late);
    expect(late).toHaveBeenCalledWith({ result, failed: true });
  });

  it('fetches again at once the plants whose list changed', async () => {
    const hass = fakeHass();
    hass.ws
      .mockResolvedValueOnce({ result: { care: { todo_list: LIST } } })
      .mockResolvedValueOnce({ result: { care: { todo_list: 'todo.other' } } })
      .mockResolvedValue({ result: { care: { todo_list: LIST } } });
    const cache = new PlantInfoCache();
    cache.listen(PLANT, vi.fn());
    cache.listen('plant.other', vi.fn());
    cache.refresh(hass, PLANT, 'A');
    cache.refresh(hass, 'plant.other', 'A');
    await settle();

    cache.listChanged(hass, LIST, 'A');
    expect(hass.ws.mock.calls.map((call) => call[0])).toEqual([
      { type: 'plant/get_info', entity_id: PLANT },
      { type: 'plant/get_info', entity_id: 'plant.other' },
      { type: 'plant/get_info', entity_id: PLANT },
    ]);
  });

  it('fetches once more after the answer when the list changes during a fetch', async () => {
    const hass = fakeHass();
    const answers: ((reply: { result: Record<string, unknown> }) => void)[] = [];
    hass.ws.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const cache = new PlantInfoCache();
    const listener = vi.fn();
    cache.listen(PLANT, listener);
    cache.refresh(hass, PLANT, 'A');
    answers[0]({ result: { care: { todo_list: LIST, version: 1 } } });
    await settle();

    cache.listChanged(hass, LIST, 'A');
    cache.listChanged(hass, LIST, 'A');
    cache.listChanged(hass, LIST, 'A');
    expect(hass.ws).toHaveBeenCalledTimes(2);
    answers[1]({ result: { care: { todo_list: LIST, version: 2 } } });
    await settle();
    expect(hass.ws).toHaveBeenCalledTimes(3);
    answers[2]({ result: { care: { todo_list: LIST, version: 3 } } });
    await settle();
    expect(hass.ws).toHaveBeenCalledTimes(3);
    expect(listener).toHaveBeenLastCalledWith({ result: { care: { todo_list: LIST, version: 3 } }, failed: false });
  });

  it('fetches as often as a card\'s max age allows, but not while a fetch is out', async () => {
    vi.useFakeTimers();
    const hass = fakeHass();
    const answers: ((reply: { result: Record<string, unknown> }) => void)[] = [];
    hass.ws.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const cache = new PlantInfoCache();
    cache.listen(PLANT, vi.fn());
    cache.refresh(hass, PLANT, 'A', 1000);

    vi.advanceTimersByTime(1001);
    cache.refresh(hass, PLANT, 'A', 1000);
    expect(hass.ws).toHaveBeenCalledTimes(1);

    answers[0]({ result });
    await settle();
    expect(hass.ws).toHaveBeenCalledTimes(1);
    cache.refresh(hass, PLANT, 'A', 1000);
    expect(hass.ws).toHaveBeenCalledTimes(2);
  });

  it('tells a listener about a failure before any result', async () => {
    const hass = fakeHass();
    hass.ws.mockRejectedValue(new Error('plant gone'));
    const cache = new PlantInfoCache();
    const listener = vi.fn();
    cache.listen(PLANT, listener);
    cache.refresh(hass, PLANT, 'A');
    await settle();
    expect(listener).toHaveBeenCalledWith({ result: undefined, failed: true });
  });
});

describe('MidnightRefresh', () => {
  it('re-renders at midnight in the given zone and arms again for the next one', () => {
    vi.useFakeTimers({ now: new Date('2026-11-23T22:00:00Z') });
    const host = fakeHost();
    const midnight = new MidnightRefresh(host);
    expect(host.addController).toHaveBeenCalledWith(midnight);
    midnight.setTimeZone('Europe/Oslo');
    midnight.hostConnected();

    vi.advanceTimersByTime(HOUR - 1);
    expect(host.requestUpdate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(24 * HOUR - 1);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(host.requestUpdate).toHaveBeenCalledTimes(2);
  });

  it('waits for both the connection and the zone before arming', () => {
    vi.useFakeTimers({ now: new Date('2026-11-23T22:00:00Z') });
    const host = fakeHost();
    const midnight = new MidnightRefresh(host);
    midnight.hostConnected();
    expect(vi.getTimerCount()).toBe(0);
    midnight.setTimeZone('UTC');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(2 * HOUR);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
  });

  it('moves the timer when the zone changes and stops it on disconnect', () => {
    vi.useFakeTimers({ now: new Date('2026-11-23T22:00:00Z') });
    const host = fakeHost();
    const midnight = new MidnightRefresh(host);
    midnight.hostConnected();
    midnight.setTimeZone('UTC');
    midnight.setTimeZone('Europe/Oslo');
    vi.advanceTimersByTime(HOUR);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);

    midnight.hostDisconnected();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(48 * HOUR);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
  });
});

describe('careClock', () => {
  it('uses Home Assistant\'s time zone', () => {
    expect(careClock(fakeHass('Pacific/Auckland')).timeZone).toBe('Pacific/Auckland');
  });

  it('refuses a hass without a time zone', () => {
    expect(() => careClock(fakeHass(''))).toThrow('time_zone');
  });
});

describe('completeCareRow', () => {
  it('completes every open item of the row', () => {
    const hass = fakeHass();
    completeCareRow(hass, LIST, waterRow(), 'A');
    expect(hass.callService.mock.calls).toEqual([
      ['todo', 'update_item', { item: 'a', status: 'completed' }, { entity_id: LIST }],
      ['todo', 'update_item', { item: 'b', status: 'completed' }, { entity_id: LIST }],
    ]);
  });

  it('refuses a row without Done', () => {
    expect(() => completeCareRow(fakeHass(), LIST, waterRow({ done: null }), 'A')).toThrow('water');
  });

  it('warns when the service call fails', async () => {
    const hass = fakeHass();
    hass.callService.mockRejectedValue(new Error('list is read-only'));
    completeCareRow(hass, LIST, waterRow({ done: { uids: ['a'], emphasis: 'solid', sensor: false } }), 'A');
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('snoozeCareRow', () => {
  // 23:30 UTC is already the 24th in Oslo
  const now = new Date('2026-11-23T23:30:00Z');

  it('moves an overdue item to today plus the days, counted in Home Assistant\'s zone', () => {
    vi.useFakeTimers({ now });
    const hass = fakeHass('Europe/Oslo');
    snoozeCareRow(hass, LIST, waterRow({ snooze: { items: [{ uid: 'a', due: '2026-11-23' }], due: '2026-11-23' } }), 1, 'A');
    expect(hass.callService.mock.calls).toEqual([
      ['todo', 'update_item', { item: 'a', due_date: '2026-11-25' }, { entity_id: LIST }],
    ]);
  });

  it('counts from the browser\'s day only when that is Home Assistant\'s zone', () => {
    vi.useFakeTimers({ now });
    const hass = fakeHass('UTC');
    snoozeCareRow(hass, LIST, waterRow({ snooze: { items: [{ uid: 'a', due: '2026-11-23' }], due: '2026-11-23' } }), 1, 'A');
    expect(hass.callService.mock.calls[0][2]).toEqual({ item: 'a', due_date: '2026-11-24' });
  });

  it('moves every open item from its own due, dated or timed', () => {
    vi.useFakeTimers({ now });
    const hass = fakeHass();
    const items = [
      { uid: 'a', due: '2026-11-26' },
      { uid: 'b', due: '2026-11-25T17:00:00+01:00' },
      { uid: 'c', due: null },
    ];
    snoozeCareRow(hass, LIST, waterRow({ snooze: { items, due: '2026-11-24' } }), 3, 'A');
    expect(hass.callService.mock.calls.map((call) => call[2])).toEqual([
      { item: 'a', due_date: '2026-11-29' },
      { item: 'b', due_datetime: '2026-11-28T16:00:00.000Z' },
      { item: 'c', due_date: '2026-11-27' },
    ]);
  });

  it('keeps the time of a timed item and writes due_datetime', () => {
    vi.useFakeTimers({ now });
    const hass = fakeHass();
    snoozeCareRow(hass, LIST, waterRow({ snooze: { items: [{ uid: 'a', due: '2026-11-20T10:00:00+01:00' }], due: '2026-11-20T10:00:00+01:00' } }), 3, 'A');
    expect(hass.callService.mock.calls[0][2]).toEqual({ item: 'a', due_datetime: '2026-11-27T09:00:00.000Z' });
  });

  it('refuses a row without snooze', () => {
    expect(() => snoozeCareRow(fakeHass(), LIST, waterRow({ snooze: null }), 1, 'A')).toThrow('water');
  });
});

describe('snoozeCareRowUntil', () => {
  it('moves every open item to the picked date, keeping the time of a timed one', () => {
    const hass = fakeHass();
    const items = [
      { uid: 'a', due: '2026-11-23' },
      { uid: 'b', due: '2026-11-23T17:00:00+01:00' },
    ];
    snoozeCareRowUntil(hass, LIST, waterRow({ snooze: { items, due: '2026-11-23' } }), '2027-03-01', 'A');
    expect(hass.callService.mock.calls.map((call) => call[2])).toEqual([
      { item: 'a', due_date: '2027-03-01' },
      { item: 'b', due_datetime: '2027-03-01T16:00:00.000Z' },
    ]);
  });
});

describe('skipCareRow', () => {
  it('moves every open item one interval on from its own due', () => {
    const hass = fakeHass();
    const items = [{ uid: 'a', due: '2026-11-20' }, { uid: 'b', due: '2026-11-22' }];
    skipCareRow(hass, LIST, waterRow({ intervalDays: 7, snooze: { items, due: '2026-11-20' } }), 'A');
    expect(hass.callService.mock.calls.map((call) => call[2])).toEqual([
      { item: 'a', due_date: '2026-11-27' },
      { item: 'b', due_date: '2026-11-29' },
    ]);
  });

  it('refuses a row without an interval', () => {
    expect(() => skipCareRow(fakeHass(), LIST, waterRow({ intervalDays: null }), 'A')).toThrow('skip');
  });
});

describe('ConfirmDoneDialog', () => {
  it('runs the action on confirm and re-renders the host when it opens and closes', () => {
    const host = fakeHost();
    const dialog = new ConfirmDoneDialog(host);
    const action = vi.fn();
    dialog.ask('Sure?', action);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
    dialog.confirm();
    expect(action).toHaveBeenCalledTimes(1);
    expect(host.requestUpdate).toHaveBeenCalledTimes(2);
    expect(() => dialog.confirm()).toThrow();
  });

  it('renders with a localised heading', () => {
    const dialog = new ConfirmDoneDialog(fakeHost());
    dialog.ask('Sure?', vi.fn());
    expect(dialog.render({ language: 'de' }).values).toContain('Als erledigt markieren');
  });

  it('confirms without a date when it offers no date field', () => {
    const dialog = new ConfirmDoneDialog(fakeHost());
    const action = vi.fn();
    dialog.ask('Sure?', action);
    dialog.confirm();
    expect(action).toHaveBeenCalledWith(null);
  });

  it('confirms today by default, or the date picked', () => {
    const dialog = new ConfirmDoneDialog(fakeHost());
    const action = vi.fn();
    dialog.ask('Sure?', action, '2026-11-30');
    dialog.confirm();
    dialog.ask('Sure?', action, '2026-11-30');
    dialog.setDate('2026-11-28');
    dialog.confirm();
    expect(action.mock.calls).toEqual([['2026-11-30'], ['2026-11-28']]);
  });

  it.each(['2026-12-01', ''])('stays open on the date "%s"', (date) => {
    const host = fakeHost();
    const dialog = new ConfirmDoneDialog(host);
    const action = vi.fn();
    dialog.ask('Sure?', action, '2026-11-30');
    dialog.setDate(date);
    dialog.confirm();
    expect(action).not.toHaveBeenCalled();
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);
  });

  it('closing a closed dialog does not re-render', () => {
    const host = fakeHost();
    const dialog = new ConfirmDoneDialog(host);
    dialog.close();
    expect(host.requestUpdate).not.toHaveBeenCalled();
  });
});

describe('pressCareDone', () => {
  it('completes a due task at once', () => {
    const hass = fakeHass();
    const dialog = new ConfirmDoneDialog(fakeHost());
    pressCareDone(hass, dialog, LIST, PLANT, waterRow(), 'A');
    expect(hass.callService).toHaveBeenCalledTimes(2);
  });

  it('asks first for a task that is not due yet, naming the date', () => {
    const hass = fakeHass();
    const dialog = new ConfirmDoneDialog(fakeHost());
    const ask = vi.spyOn(dialog, 'ask');
    const row = waterRow({ status: { kind: 'due', days: 9, date: '2026-12-02' }, done: { uids: ['a'], emphasis: 'outlined', sensor: false } });
    pressCareDone(hass, dialog, LIST, PLANT, row, 'A');
    expect(hass.callService).not.toHaveBeenCalled();
    expect(ask.mock.calls[0][0]).toBe('Not due until 2 Dec. Mark as done now?');

    dialog.confirm();
    expect(hass.callService).toHaveBeenCalledWith('todo', 'update_item', { item: 'a', status: 'completed' }, { entity_id: LIST });
  });

  it('asks a sensor row whether to close what the sensor has not seen', () => {
    const dialog = new ConfirmDoneDialog(fakeHost());
    const ask = vi.spyOn(dialog, 'ask');
    const row = waterRow({ status: { kind: 'due_today' }, done: { uids: ['a'], emphasis: 'outlined', sensor: true } });
    pressCareDone(fakeHass(), dialog, LIST, PLANT, row, 'A');
    expect(ask.mock.calls[0][0]).toBe('The sensor has not seen a watering. Mark as done anyway?');
  });

  describe('with a date', () => {
    // 23:30 UTC is already the 1st in Oslo
    const now = new Date('2026-11-30T23:30:00Z');
    const early = waterRow({ status: { kind: 'due', days: 3, date: '2026-12-04' }, done: { uids: ['a'], emphasis: 'outlined', sensor: false } });

    it('offers today in Home Assistant\'s zone', () => {
      vi.useFakeTimers({ now });
      const dialog = new ConfirmDoneDialog(fakeHost());
      const ask = vi.spyOn(dialog, 'ask');
      pressCareDone(fakeHass(), dialog, LIST, PLANT, early, 'A');
      expect(ask.mock.calls[0][2]).toBe('2026-12-01');
    });

    it('completes the items for today', () => {
      vi.useFakeTimers({ now });
      const hass = fakeHass();
      const dialog = new ConfirmDoneDialog(fakeHost());
      pressCareDone(hass, dialog, LIST, PLANT, early, 'A');
      dialog.confirm();
      expect(hass.callService.mock.calls).toEqual([
        ['todo', 'update_item', { item: 'a', status: 'completed' }, { entity_id: LIST }],
      ]);
    });

    it('records an earlier day through plant', () => {
      vi.useFakeTimers({ now });
      const hass = fakeHass();
      const dialog = new ConfirmDoneDialog(fakeHost());
      pressCareDone(hass, dialog, LIST, PLANT, early, 'A');
      dialog.setDate('2026-11-29');
      dialog.confirm();
      expect(hass.callService.mock.calls).toEqual([
        ['plant', 'mark_cared', { care: 'water', date: '2026-11-29' }, { entity_id: PLANT }],
      ]);
    });

    it('offers no date for a custom task', () => {
      const dialog = new ConfirmDoneDialog(fakeHost());
      const ask = vi.spyOn(dialog, 'ask');
      pressCareDone(fakeHass(), dialog, LIST, PLANT, { ...early, key: 'task:clean-leaves' }, 'A');
      expect(ask.mock.calls[0][2]).toBeNull();
    });

    it('offers no date when plant has no mark_cared action', () => {
      const hass = fakeHass();
      hass.services = {};
      const dialog = new ConfirmDoneDialog(fakeHost());
      const ask = vi.spyOn(dialog, 'ask');
      pressCareDone(hass, dialog, LIST, PLANT, early, 'A');
      expect(ask.mock.calls[0][2]).toBeNull();
    });
  });
});

describe('careStatusText', () => {
  const clock: Clock = { now: new Date('2026-11-23T12:00:00+01:00'), timeZone: 'Europe/Oslo' };

  it.each([
    [{ kind: 'none' }, ''],
    [{ kind: 'due_today' }, 'due today'],
    [{ kind: 'overdue', days: 3 }, '3 days late'],
    [{ kind: 'overdue', days: 1 }, '1 day late'],
    [{ kind: 'due', days: 1, date: '2026-11-24' }, 'due tomorrow (24 Nov)'],
    [{ kind: 'due', days: 9, date: '2026-12-02' }, 'due in 9 days (2 Dec)'],
    [{ kind: 'prediction', at: '2026-11-23T20:00:00+01:00' }, 'dry today at this rate'],
    [{ kind: 'prediction', at: '2026-11-24T20:00:00+01:00' }, '~1 day at this rate (24 Nov)'],
    [{ kind: 'prediction', at: '2026-11-26T20:00:00+01:00' }, '~3 days at this rate (26 Nov)'],
  ] as [CareRow['status'], string][])('words %o', (status, expected) => {
    expect(careStatusText(fakeHass(), waterRow({ status }), clock)).toBe(expected);
  });
});

describe('CareTasksController', () => {
  const care = {
    todo_list: LIST,
    modes: { water: 'interval', fertilize: 'none', repot: 'none', prune: 'none' },
    intervals: { water: 7, fertilize: 0, repot: 0, prune: 0 },
    events: { water: '', fertilize: '', repot: '', prune: '' },
    next_watering: null,
    marker_separator: ' · ',
  };
  const stateObj = { entity_id: PLANT, state: 'ok', attributes: {} } as unknown as HomeAssistantEntity;
  const clock: Clock = { now: new Date('2026-11-23T12:00:00+01:00'), timeZone: 'Europe/Oslo' };
  const open: CareTasksController[] = [];

  function controller(host: FakeHost): CareTasksController {
    const created = new CareTasksController(host, 'Test card');
    created.hostConnected();
    open.push(created);
    return created;
  }

  afterEach(() => {
    for (const created of open.splice(0)) {
      created.dispose();
    }
  });

  it('fetches the plant info, follows its to-do list and builds rows from the live items', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const host = fakeHost();
    const tasks = controller(host);
    expect(tasks.care).toBeUndefined();

    tasks.update(hass, PLANT);
    await settle();
    expect(hass.ws).toHaveBeenCalledWith({ type: 'plant/get_info', entity_id: PLANT });
    expect(tasks.care).toEqual(care);
    expect(hass.subscriptions.map((s) => s.message.entity_id)).toEqual([LIST]);

    hass.subscriptions[0].callback({ items: [item('a', '2026-11-20')] });
    const water = tasks.rows(stateObj, clock).find((row) => row.key === 'water');
    expect(water?.status).toEqual({ kind: 'overdue', days: 3 });
    expect(water?.done).toEqual({ uids: ['a'], emphasis: 'solid', sensor: false });
    expect(host.requestUpdate).toHaveBeenCalled();
  });

  it('reports an error until a fetch answers, and again when a later one fails', async () => {
    vi.useFakeTimers();
    const hass = fakeHass();
    hass.ws.mockRejectedValueOnce(new Error('starting')).mockResolvedValueOnce({ result: { care } }).mockRejectedValueOnce(new Error('gone'));
    const host = fakeHost();
    const tasks = controller(host);
    tasks.update(hass, PLANT);
    await settle();
    expect(tasks.care).toBeUndefined();
    expect(tasks.careError).toBe(true);
    expect(host.requestUpdate).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(PLANT_INFO_INTERVAL_MS + 1);
    tasks.update(hass, PLANT);
    await settle();
    expect(tasks.care).toEqual(care);
    expect(tasks.careError).toBe(false);

    vi.advanceTimersByTime(PLANT_INFO_INTERVAL_MS + 1);
    tasks.update(hass, PLANT);
    await settle();
    expect(tasks.care).toEqual(care);
    expect(tasks.careError).toBe(true);
  });

  it('gives a card joining after a failed refresh the last good care block and the error', async () => {
    vi.useFakeTimers();
    const hass = fakeHass();
    hass.ws.mockResolvedValueOnce({ result: { care } }).mockRejectedValueOnce(new Error('gone'));
    const first = controller(fakeHost());
    first.update(hass, PLANT);
    await settle();
    vi.advanceTimersByTime(PLANT_INFO_INTERVAL_MS + 1);
    first.update(hass, PLANT);
    await settle();

    const second = controller(fakeHost());
    second.update(hass, PLANT);
    expect(second.care).toEqual(care);
    expect(second.careError).toBe(true);
  });

  it('shares the fetch and the subscription between two cards of the same plant', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const first = controller(fakeHost());
    const second = controller(fakeHost());
    first.update(hass, PLANT);
    second.update(hass, PLANT);
    await settle();

    expect(hass.ws).toHaveBeenCalledTimes(1);
    expect(hass.subscriptions).toHaveLength(1);
    expect(second.care).toEqual(care);
  });

  it('fetches again on reconnect when the cache forgot the plant meanwhile', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const host = fakeHost();
    const tasks = controller(host);
    tasks.update(hass, PLANT);
    tasks.hostDisconnected();
    await settle();
    expect(tasks.care).toBeUndefined();

    tasks.hostConnected();
    await settle();
    expect(hass.ws).toHaveBeenCalledTimes(2);
    expect(tasks.care).toEqual(care);
  });

  it('lets go of the list when the host disconnects', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const tasks = controller(fakeHost());
    tasks.update(hass, PLANT);
    await settle();
    hass.subscriptions[0].resolve();

    tasks.hostDisconnected();
    await settle();
    expect(hass.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('starts over when the card is pointed at another plant', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const tasks = controller(fakeHost());
    tasks.update(hass, PLANT);
    await settle();

    hass.subscriptions[0].resolve();

    tasks.update(hass, 'plant.basil');
    expect(tasks.care).toBeUndefined();
    expect(hass.ws).toHaveBeenLastCalledWith({ type: 'plant/get_info', entity_id: 'plant.basil' });
    await settle();
    expect(hass.subscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
    expect(tasks.care).toEqual(care);
  });

  it('closes an open early-Done question when the card moves to another plant', async () => {
    const hass = fakeHass();
    hass.ws.mockResolvedValue({ result: { care } });
    const host = fakeHost();
    const tasks = controller(host);
    tasks.update(hass, PLANT);
    await settle();
    const row = waterRow({ status: { kind: 'due', days: 9, date: '2026-12-02' }, done: { uids: ['a'], emphasis: 'outlined', sensor: false } });
    tasks.pressDone(row);
    expect(tasks.renderConfirmDialog().values).toContain('Not due until 2 Dec. Mark as done now?');

    tasks.update(hass, 'plant.basil');
    expect(tasks.renderConfirmDialog().values).toEqual([]);
    expect(hass.callService).not.toHaveBeenCalled();
  });

  it('removes itself and its midnight timer from the host on dispose', () => {
    const host = fakeHost();
    const tasks = controller(host);
    tasks.dispose();
    expect(host.removeController).toHaveBeenCalledTimes(2);
    expect(host.removeController).toHaveBeenCalledWith(tasks);
    open.splice(0);
  });
});
