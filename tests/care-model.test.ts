import { describe, it, expect } from 'vitest';
import {
  AlertLevel,
  buildCareRows,
  buildTaskRows,
  taskMarkerOf,
  careDatesFromStates,
  careOfItem,
  completedToday,
  CareInfo,
  CareMode,
  CareRow,
  CareRowInput,
  CareType,
  Clock,
  dueInDays,
  doneConfirmation,
  dueUpdateOn,
  earliestSnoozeDate,
  daysUntilCare,
  formatCareDate,
  initiallyExpanded,
  careHeaderDisplayType,
  msUntilMidnight,
  nextCareRows,
  nothingDue,
  predictionDays,
  progressFraction,
  readingsFromPlantInfo,
  rowKeysFromShowCare,
  RowKey,
  skipInterval,
  skippedDueUpdate,
  snoozedDue,
  snoozedDueUpdate,
  statusLabel,
  TodoItem,
} from '../src/care/model';

const clock: Clock = { now: new Date('2026-11-23T12:00:00+01:00'), timeZone: 'Europe/Oslo' };
const PLANT = 'plant.plant_004';
const SEP = ' · ';

function careInfo(modes: Partial<Record<CareType, CareMode>> = {}, todoList: string | null = 'todo.plant_care'): CareInfo {
  return {
    todo_list: todoList,
    modes: { water: 'none', fertilize: 'none', repot: 'none', prune: 'none', ...modes },
    intervals: { water: 0, fertilize: 0, repot: 0, prune: 0 },
    events: { water: '', fertilize: '', repot: '', prune: '' },
    next_watering: null,
    marker_separator: SEP,
  };
}

function input(overrides: Partial<CareRowInput> = {}): CareRowInput {
  return {
    plantEntityId: PLANT,
    attributes: {},
    care: careInfo(),
    items: [],
    lastDone: {},
    nextWatering: null,
    readings: {},
    ...overrides,
  };
}

function item(careType: string, overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    uid: `uid-${careType}`,
    summary: `Do ${careType}`,
    status: 'needs_action',
    description: `${PLANT}${SEP}${careType}`,
    ...overrides,
  };
}

function problems(...sensorTypes: string[]) {
  return { problems: sensorTypes.map((sensor_type) => ({ sensor_type, status: 'Low' })) };
}

function problemWithStatus(sensorType: string, status: 'Low' | 'High') {
  return { problems: [{ sensor_type: sensorType, status }] };
}

function row(rows: CareRow[], key: RowKey): CareRow {
  const found = rows.find((r) => r.key === key);
  if (!found) {
    throw new Error(`no ${key} row`);
  }
  return found;
}

describe('careOfItem', () => {
  it('reads the care type from the marker', () => {
    expect(careOfItem(item('water'), PLANT, SEP)).toBe('water');
  });

  it('ignores plants whose id only shares a prefix', () => {
    const other = item('water', { description: `plant.plant_0040${SEP}water` });
    expect(careOfItem(other, PLANT, SEP)).toBeNull();
  });

  it('ignores unknown care types', () => {
    expect(careOfItem(item('weed'), PLANT, SEP)).toBeNull();
  });

  it('finds the marker on a later description line', () => {
    const multi = item('water', { description: `Remember the saucer\n${PLANT}${SEP}water` });
    expect(careOfItem(multi, PLANT, SEP)).toBe('water');
  });

  it('returns null without a description', () => {
    expect(careOfItem(item('water', { description: undefined }), PLANT, SEP)).toBeNull();
  });
});

describe('dueInDays', () => {
  it.each([
    ['2026-11-23', 0],
    ['2026-11-20', -3],
    ['2026-12-02', 9],
    ['2026-11-24T12:00:00+01:00', 1],
  ])('counts calendar days for %s', (due, expected) => {
    expect(dueInDays(due, clock)).toBe(expected);
  });

  it('gives a date-only and a datetime due on the same day the same result', () => {
    expect(dueInDays('2026-12-02T08:00:00+01:00', clock)).toBe(dueInDays('2026-12-02', clock));
  });

  it('counts the days in the given zone, not the browser\'s', () => {
    // 23:30 UTC on the 23rd is already the 24th in Oslo
    const lateEvening = { now: new Date('2026-11-23T23:30:00Z'), timeZone: 'Europe/Oslo' };
    expect(dueInDays('2026-11-24', lateEvening)).toBe(0);
    expect(dueInDays('2026-11-24', { ...lateEvening, timeZone: 'UTC' })).toBe(1);
    expect(dueInDays('2026-11-24T22:30:00Z', lateEvening)).toBe(0);
    expect(dueInDays('2026-11-24T22:30:00Z', { ...lateEvening, timeZone: 'UTC' })).toBe(1);
  });
});

describe('buildCareRows water', () => {
  it('W1 ignores items without a list', () => {
    const base = { care: careInfo({ water: 'interval' }, null), items: [item('water', { due: '2026-11-23' })] };
    const predicted = row(buildCareRows(input({ ...base, nextWatering: '2026-11-25T10:00:00+01:00' }), clock), 'water');
    expect(predicted.done).toBeNull();
    expect(predicted.alert).toBeNull();
    expect(predicted.status).toEqual({ kind: 'prediction', at: '2026-11-25T10:00:00+01:00' });
    const plain = row(buildCareRows(input(base), clock), 'water');
    expect(plain.status).toEqual({ kind: 'none' });
    expect(plain.done).toBeNull();
  });

  it('W2 sensor mode without item shows the prediction', () => {
    const water = row(
      buildCareRows(input({ care: careInfo({ water: 'sensor' }), nextWatering: '2026-11-25T10:00:00+01:00' }), clock),
      'water',
    );
    expect(water.status).toEqual({ kind: 'prediction', at: '2026-11-25T10:00:00+01:00' });
    expect(water.alert).toBeNull();
    expect(water.done).toBeNull();
  });

  it('W3 sensor mode with moisture problem and due item is an alert with an outlined sensor Done', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'sensor' }),
          items: [item('water', { due: '2026-11-23' })],
          attributes: problems('moisture'),
        }),
        clock,
      ),
      'water',
    );
    expect(water.alert).toBe('error');
    expect(water.status).toEqual({ kind: 'due_today' });
    expect(water.done).toEqual({ uids: ['uid-water'], emphasis: 'outlined', sensor: true });
  });

  it('W3 sensor mode with a moisture problem and no open item is due today, prediction or not', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'sensor' }),
          attributes: problems('moisture'),
          nextWatering: '2026-11-25T10:00:00+01:00',
        }),
        clock,
      ),
      'water',
    );
    expect(water.alert).toBe('error');
    expect(water.status).toEqual({ kind: 'due_today' });
    expect(water.done).toBeNull();
  });

  it('a High moisture problem is not a watering due today', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'sensor' }),
          attributes: problemWithStatus('moisture', 'High'),
        }),
        clock,
      ),
      'water',
    );
    expect(water.status).toEqual({ kind: 'none' });
    expect(water.alert).toBe('error');
    expect(water.done).toBeNull();
  });

  it('W3 snoozed: a moisture problem with an item due later is a yellow snoozed row', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'sensor' }),
          items: [item('water', { due: '2026-11-26' })],
          attributes: problems('moisture'),
        }),
        clock,
      ),
      'water',
    );
    expect(water.alert).toBe('warning');
    expect(water.status).toEqual({ kind: 'snoozed', days: 3, date: '2026-11-26' });
    expect(statusLabel(water.status, clock)).toEqual({ key: 'care_status_snoozed', date: '2026-11-26' });
    expect(water.snooze).toBeNull();
  });

  it('W4 interval mode offers a solid Done when due today', () => {
    const care = careInfo({ water: 'interval' });
    care.intervals.water = 7;
    const water = row(buildCareRows(input({ care, items: [item('water', { due: '2026-11-23' })] }), clock), 'water');
    expect(water.done).toEqual({ uids: ['uid-water'], emphasis: 'solid', sensor: false });
    expect(water.intervalDays).toBe(7);
  });

  it('an open item without a due date is due now', () => {
    const water = row(buildCareRows(input({ care: careInfo({ water: 'interval' }), items: [item('water')] }), clock), 'water');
    expect(water.status).toEqual({ kind: 'due_today' });
    expect(water.alert).toBe('error');
    expect(water.done).toEqual({ uids: ['uid-water'], emphasis: 'solid', sensor: false });
    expect(water.snooze).toEqual({ items: [{ uid: 'uid-water', due: null }], due: '2026-11-23' });
  });

  it('an undated item among dated ones makes the row due now, unless one is already overdue', () => {
    const care = careInfo({ water: 'interval' });
    const mixed = [item('water', { uid: 'undated' }), item('water', { uid: 'later', due: '2026-11-30' })];
    const water = row(buildCareRows(input({ care, items: mixed }), clock), 'water');
    expect(water.status).toEqual({ kind: 'due_today' });
    expect(water.done).toEqual({ uids: ['undated', 'later'], emphasis: 'solid', sensor: false });
    expect(water.snooze).toEqual({ items: [{ uid: 'undated', due: null }, { uid: 'later', due: '2026-11-30' }], due: '2026-11-23' });

    const overdue = [item('water', { uid: 'undated' }), item('water', { uid: 'late', due: '2026-11-20' })];
    expect(row(buildCareRows(input({ care, items: overdue }), clock), 'water').status).toEqual({ kind: 'overdue', days: 3 });
  });
});

describe('buildCareRows fertilize', () => {
  it('F2 interval not yet due is outlined and not an alert', () => {
    const fertilize = row(
      buildCareRows(input({ care: careInfo({ fertilize: 'interval' }), items: [item('fertilize', { due: '2026-12-02' })] }), clock),
      'fertilize',
    );
    expect(fertilize.status).toEqual({ kind: 'due', days: 9, date: '2026-12-02' });
    expect(fertilize.done?.emphasis).toBe('outlined');
    expect(fertilize.alert).toBeNull();
  });

  it('F3 overdue is an alert with a solid Done', () => {
    const fertilize = row(
      buildCareRows(input({ care: careInfo({ fertilize: 'interval' }), items: [item('fertilize', { due: '2026-11-20' })] }), clock),
      'fertilize',
    );
    expect(fertilize.status).toEqual({ kind: 'overdue', days: 3 });
    expect(fertilize.alert).toBe('error');
    expect(fertilize.done?.emphasis).toBe('solid');
  });

  it('F4 mode none takes last done from a completed item', () => {
    const completed = item('fertilize', { status: 'completed', completed: '2026-10-30T09:00:00+01:00' });
    const fertilize = row(buildCareRows(input({ items: [completed] }), clock), 'fertilize');
    expect(fertilize.lastDone).toBe('2026-10-30T09:00:00+01:00');
    expect(fertilize.done).toBeNull();
  });

  it('F5 sensor mode with conductivity problem and due item alerts with an outlined sensor Done', () => {
    const fertilize = row(
      buildCareRows(
        input({
          care: careInfo({ fertilize: 'sensor' }),
          items: [item('fertilize', { due: '2026-11-23' })],
          attributes: problems('conductivity'),
        }),
        clock,
      ),
      'fertilize',
    );
    expect(fertilize.alert).toBe('error');
    expect(fertilize.done).toEqual({ uids: ['uid-fertilize'], emphasis: 'outlined', sensor: true });
  });

  it('keeps the sensor Done outlined even when the item is overdue', () => {
    const fertilize = row(
      buildCareRows(input({ care: careInfo({ fertilize: 'sensor' }), items: [item('fertilize', { due: '2026-11-20' })] }), clock),
      'fertilize',
    );
    expect(fertilize.done).toEqual({ uids: ['uid-fertilize'], emphasis: 'outlined', sensor: true });
  });

  it('F6 sensor mode without item has no status and no alert', () => {
    const fertilize = row(buildCareRows(input({ care: careInfo({ fertilize: 'sensor' }) }), clock), 'fertilize');
    expect(fertilize.status).toEqual({ kind: 'none' });
    expect(fertilize.alert).toBeNull();
  });

  it('a conductivity problem without an open item is due today, with or without a list', () => {
    for (const todoList of ['todo.plant_care', null]) {
      const fertilize = row(
        buildCareRows(input({ care: careInfo({ fertilize: 'sensor' }, todoList), attributes: problems('conductivity') }), clock),
        'fertilize',
      );
      expect(fertilize.status).toEqual({ kind: 'due_today' });
      expect(fertilize.alert).toBe('error');
      expect(fertilize.done).toBeNull();
    }
  });

  it('a High conductivity problem is not a fertilizing due today', () => {
    const fertilize = row(
      buildCareRows(
        input({ care: careInfo({ fertilize: 'sensor' }), attributes: problemWithStatus('conductivity', 'High') }),
        clock,
      ),
      'fertilize',
    );
    expect(fertilize.status).toEqual({ kind: 'none' });
    expect(fertilize.alert).toBe('error');
    expect(fertilize.done).toBeNull();
  });

  it('a High problem on one row does not hide a Low problem on another', () => {
    const rows = buildCareRows(
      input({
        care: careInfo({ water: 'sensor', fertilize: 'sensor' }),
        attributes: {
          problems: [
            { sensor_type: 'moisture', status: 'High' },
            { sensor_type: 'conductivity', status: 'Low' },
          ],
        },
      }),
      clock,
    );
    expect(row(rows, 'water').status).toEqual({ kind: 'none' });
    expect(row(rows, 'water').alert).toBe('error');
    expect(row(rows, 'fertilize').status).toEqual({ kind: 'due_today' });
    expect(row(rows, 'fertilize').alert).toBe('error');
  });

  function problemRow(key: 'water' | 'fertilize', lastDone: Partial<Record<CareType, string>>): CareRow {
    const sensor = key === 'water' ? 'moisture' : 'conductivity';
    return row(buildCareRows(input({ care: careInfo({ [key]: 'sensor' }), attributes: problems(sensor), lastDone }), clock), key);
  }

  it('a moisture problem the day after watering by hand waits for the sensor, in yellow', () => {
    const water = problemRow('water', { water: '2026-11-22T20:00:00+01:00' });
    expect(water.status).toEqual({ kind: 'awaiting_sensor', date: '2026-11-22' });
    expect(water.alert).toBe('warning');
    expect(daysUntilCare(water, clock)).toBeNull();
  });

  it('a moisture problem two days after the last watering is due today again', () => {
    expect(problemRow('water', { water: '2026-11-21T20:00:00+01:00' }).status).toEqual({ kind: 'due_today' });
  });

  it('a conductivity problem waits for the sensor until the plant is watered after fertilizing', () => {
    const fertilize = problemRow('fertilize', {
      fertilize: '2026-11-15T10:00:00+01:00',
      water: '2026-11-14T10:00:00+01:00',
    });
    expect(fertilize.status).toEqual({ kind: 'awaiting_sensor', date: '2026-11-15' });
    expect(fertilize.alert).toBe('warning');
  });

  it('a conductivity problem the day after the watering that followed fertilizing still waits', () => {
    const fertilize = problemRow('fertilize', {
      fertilize: '2026-11-15T10:00:00+01:00',
      water: '2026-11-22T10:00:00+01:00',
    });
    expect(fertilize.status).toEqual({ kind: 'awaiting_sensor', date: '2026-11-15' });
  });

  it('a conductivity problem more than a day after the following watering is due today again', () => {
    const fertilize = problemRow('fertilize', {
      fertilize: '2026-11-15T10:00:00+01:00',
      water: '2026-11-21T10:00:00+01:00',
    });
    expect(fertilize.status).toEqual({ kind: 'due_today' });
    expect(fertilize.alert).toBe('error');
  });

  it('collects every open item of the type for Done', () => {
    const items = [
      item('fertilize', { uid: 'a', due: '2026-11-25' }),
      item('fertilize', { uid: 'b', due: '2026-11-22' }),
    ];
    const fertilize = row(buildCareRows(input({ care: careInfo({ fertilize: 'interval' }), items }), clock), 'fertilize');
    expect(fertilize.done?.uids).toEqual(['a', 'b']);
    expect(fertilize.status).toEqual({ kind: 'overdue', days: 1 });
  });
});

describe('buildCareRows light, soil and prune', () => {
  it('shows light with its text and alerts on a dli problem', () => {
    const light = row(buildCareRows(input({ attributes: { care_sunlight: 'Bright', ...problems('dli') } }), clock), 'light');
    expect(light.alert).toBe('error');
    expect(light.texts).toEqual(['Bright']);
    expect(light.status).toEqual({ kind: 'none' });
    expect(light.done).toBeNull();
  });

  it('alerts on a High light problem too', () => {
    const light = row(
      buildCareRows(input({ attributes: { care_sunlight: 'Bright', ...problemWithStatus('dli', 'High') } }), clock),
      'light',
    );
    expect(light.alert).toBe('error');
    expect(light.status).toEqual({ kind: 'none' });
  });

  it('hides light without text and problem', () => {
    const keys = buildCareRows(input(), clock).map((r) => r.key);
    expect(keys).not.toContain('light');
  });

  it('shows soil text and never alerts', () => {
    const everything = problems('moisture', 'conductivity', 'illuminance', 'dli');
    const soil = row(buildCareRows(input({ attributes: { care_soil: 'Loose', ...everything } }), clock), 'soil');
    expect(soil.texts).toEqual(['Loose']);
    expect(soil.alert).toBeNull();
  });

  it('hides soil without text', () => {
    expect(buildCareRows(input(), clock).map((r) => r.key)).not.toContain('soil');
  });

  it('hides prune without text, mode, last done or item', () => {
    expect(buildCareRows(input(), clock).map((r) => r.key)).toEqual(['water', 'fertilize', 'repot']);
  });

  it.each([
    ['text', input({ attributes: { care_pruning: 'In spring' } })],
    ['interval mode', input({ care: careInfo({ prune: 'interval' }) })],
    ['open item', input({ items: [item('prune')] })],
    ['last done', input({ lastDone: { prune: '2026-10-01T10:00:00+02:00' } })],
  ])('shows prune with %s', (_name, rowInput) => {
    expect(buildCareRows(rowInput, clock).map((r) => r.key)).toContain('prune');
  });

  it('keeps fixed order', () => {
    const attributes = { care_pruning: 'a', care_sunlight: 'b', care_soil: 'c' };
    expect(buildCareRows(input({ attributes }), clock).map((r) => r.key)).toEqual([
      'water',
      'fertilize',
      'repot',
      'prune',
      'light',
      'soil',
    ]);
  });
});

describe('buildCareRows without care block', () => {
  it('shows text only, no status and no Done', () => {
    const attributes = { care_watering: 'Weekly', care_soil: 'Loose' };
    const rows = buildCareRows(input({ care: null, attributes, items: [item('water', { due: '2026-11-20' })] }), clock);
    expect(rows.length).toBeLessThanOrEqual(6);
    expect(row(rows, 'water').texts).toEqual(['Weekly']);
    for (const r of rows) {
      expect(r.done).toBeNull();
      expect(r.snooze).toBeNull();
      expect(r.status).toEqual({ kind: 'none' });
    }
  });
});

describe('last done', () => {
  it('stays null for a completed item without completed timestamp', () => {
    const completed = item('water', { status: 'completed' });
    expect(row(buildCareRows(input({ items: [completed] }), clock), 'water').lastDone).toBeNull();
  });

  it('prefers the event value over a completed item', () => {
    const completed = item('water', { status: 'completed', completed: '2026-10-30T09:00:00+01:00' });
    const water = row(
      buildCareRows(input({ items: [completed], lastDone: { water: '2026-11-20T08:00:00+01:00' } }), clock),
      'water',
    );
    expect(water.lastDone).toBe('2026-11-20T08:00:00+01:00');
  });

  it('ignores a completed item with an unparsable timestamp', () => {
    const items = [
      item('water', { uid: 'bad', status: 'completed', completed: 'not a date' }),
      item('water', { uid: 'good', status: 'completed', completed: '2026-11-01T09:00:00+01:00' }),
    ];
    const water = row(buildCareRows(input({ care: careInfo({ water: 'interval' }), items }), clock), 'water');
    expect(water.lastDone).toBe('2026-11-01T09:00:00+01:00');
  });

  it('treats an open item with an unparsable due as undated, so due now', () => {
    const items = [item('water', { due: 'garbage' })];
    const water = row(buildCareRows(input({ care: careInfo({ water: 'interval' }), items }), clock), 'water');
    expect(water.status).toEqual({ kind: 'due_today' });
    expect(water.done).toEqual({ uids: ['uid-water'], emphasis: 'solid', sensor: false });
    expect(water.snooze).toEqual({ items: [{ uid: 'uid-water', due: null }], due: '2026-11-23' });
  });

  it('uses the newest completed item', () => {
    const items = [
      item('water', { uid: 'old', status: 'completed', completed: '2026-10-01T09:00:00+01:00' }),
      item('water', { uid: 'new', status: 'completed', completed: '2026-11-01T09:00:00+01:00' }),
    ];
    expect(row(buildCareRows(input({ items }), clock), 'water').lastDone).toBe('2026-11-01T09:00:00+01:00');
  });
});

describe('built-in rows from plant\'s open items and last done', () => {
  function reported(overrides: Partial<CareInfo> = {}): CareInfo {
    return {
      ...careInfo({ water: 'interval' }),
      intervals: { water: 7, fertilize: 0, repot: 0, prune: 0 },
      last_done: { water: '2026-11-17', fertilize: null, repot: null, prune: null },
      open_items: { water: [{ uid: 'u1', due: '2026-11-24' }], fertilize: [], repot: [], prune: [] },
      ...overrides,
    };
  }

  it('takes the due, Done and last done from plant, not from the item markers', () => {
    const markedItems = [item('water', { uid: 'marked', due: '2026-11-20' }), item('water', { uid: 'old', status: 'completed', completed: '2026-11-22T09:00:00+01:00' })];
    const water = row(buildCareRows(input({ care: reported(), items: markedItems, lastDone: { water: '2026-11-22T09:00:00+01:00' } }), clock), 'water');
    expect(water.status).toEqual({ kind: 'due', days: 1, date: '2026-11-24' });
    expect(water.done).toEqual({ uids: ['u1'], emphasis: 'outlined', sensor: false });
    expect(water.snooze).toEqual({ items: [{ uid: 'u1', due: '2026-11-24' }], due: '2026-11-24' });
    expect(water.lastDone).toBe('2026-11-17');
    expect(water.progress).toBeCloseTo(6 / 7);
  });

  it('shows last done but offers no Done without a working list', () => {
    const care = reported({ todo_list: null, open_items: { water: null, fertilize: null, repot: null, prune: null } });
    const water = row(buildCareRows(input({ care }), clock), 'water');
    expect(water.status).toEqual({ kind: 'none' });
    expect(water.done).toBeNull();
    expect(water.lastDone).toBe('2026-11-17');
  });

  it('still builds custom task rows from the markers', () => {
    const rows = buildTaskRows(input({ care: reported(), items: [item('task:fill', { due: '2026-11-23' })] }), clock);
    expect(rows.map((r) => r.key)).toEqual(['task:fill']);
  });

  it('takes care done today from last done, and custom tasks from the items', () => {
    const care = reported({ last_done: { water: '2026-11-23', fertilize: '2026-11-22', repot: null, prune: null } });
    const items = [
      item('water', { uid: 'w', status: 'completed', completed: '2026-11-23T08:00:00Z' }),
      item('task:fill', { uid: 't', summary: 'Fill cistern', status: 'completed', completed: '2026-11-23T08:00:00Z' }),
    ];
    expect(completedToday(input({ care, items }), clock)).toEqual([
      { id: `${PLANT}|water`, key: 'water', summary: null },
      { id: 't', key: 'task:fill', summary: 'Fill cistern' },
    ]);
  });
  it('takes care done today from last done when the plant has no to-do list', () => {
    const care = reported({ todo_list: null, last_done: { water: '2026-11-23', fertilize: null, repot: null, prune: null } });
    expect(completedToday(input({ care }), clock)).toEqual([
      { id: `${PLANT}|water`, key: 'water', summary: null },
    ]);
  });
});

describe('progress and snooze on rows', () => {
  it('sets progress on interval rows with last done and due', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'interval' }),
          items: [item('water', { due: '2026-12-02' })],
          lastDone: { water: '2026-11-17' },
        }),
        clock,
      ),
      'water',
    );
    expect(water.progress).toBeCloseTo(0.4);
  });

  it('leaves progress null in sensor mode', () => {
    const water = row(
      buildCareRows(
        input({
          care: careInfo({ water: 'sensor' }),
          items: [item('water', { due: '2026-12-02' })],
          lastDone: { water: '2026-11-17' },
        }),
        clock,
      ),
      'water',
    );
    expect(water.progress).toBeNull();
  });

  it.each([
    ['interval', '2026-11-25', true],
    ['interval', '2026-11-26', false],
    ['interval', '2026-11-20', true],
    ['sensor', '2026-11-25', true],
    ['sensor', '2026-11-26', false],
    ['sensor', '2026-11-20', true],
  ] as const)('snooze in %s mode with due %s is set: %s', (mode, due, expectSet) => {
    const rows = buildCareRows(input({ care: careInfo({ water: mode }), items: [item('water', { due })] }), clock);
    const snooze = row(rows, 'water').snooze;
    if (expectSet) {
      expect(snooze).toEqual({ items: [{ uid: 'uid-water', due }], due });
    } else {
      expect(snooze).toBeNull();
    }
  });

  it('has no snooze without a list', () => {
    const rows = buildCareRows(
      input({ care: careInfo({ water: 'interval' }, null), items: [item('water', { due: '2026-11-20' })] }),
      clock,
    );
    expect(row(rows, 'water').snooze).toBeNull();
  });

  it('snoozes repot rows too', () => {
    const rows = buildCareRows(input({ items: [item('repot', { due: '2026-11-23' })] }), clock);
    expect(row(rows, 'repot').snooze).not.toBeNull();
  });
});

describe('progressFraction', () => {
  it('measures elapsed days of the interval', () => {
    expect(progressFraction('2026-11-17', '2026-12-02', clock)).toBeCloseTo(0.4);
  });

  it('is 1 when due has passed', () => {
    expect(progressFraction('2026-11-01', '2026-11-20', clock)).toBe(1);
  });

  it('is 1 when due is not after last done', () => {
    expect(progressFraction('2026-12-02', '2026-11-30', clock)).toBe(1);
    expect(progressFraction('2026-11-30', '2026-11-30', clock)).toBe(1);
  });

  it('is null when either date is missing', () => {
    expect(progressFraction(null, '2026-12-02', clock)).toBeNull();
    expect(progressFraction('2026-11-17', null, clock)).toBeNull();
  });
});

describe('snoozedDue', () => {
  it('counts from today when overdue', () => {
    expect(snoozedDue('2026-11-20', 3, clock)).toBe('2026-11-26');
  });

  it('counts from the current due when in the future', () => {
    expect(snoozedDue('2026-12-02', 1, clock)).toBe('2026-12-03');
  });

  it('counts from today without a due', () => {
    expect(snoozedDue(null, 7, clock)).toBe('2026-11-30');
  });
});

describe('dueUpdateOn', () => {
  it('moves a dated item to the date and a timed one to the same time on that date', () => {
    expect(dueUpdateOn('2026-11-20', '2027-03-15', clock)).toEqual({ due_date: '2027-03-15' });
    // 10:00 in Oslo is 09:00 UTC in winter and 08:00 UTC in summer
    expect(dueUpdateOn('2026-11-20T10:00:00+01:00', '2027-04-01', clock)).toEqual({ due_datetime: '2027-04-01T08:00:00.000Z' });
  });

  it('refuses a value that is not a date', () => {
    expect(() => dueUpdateOn('2026-11-20', '', clock)).toThrow('Not a date');
  });
});

describe('earliestSnoozeDate', () => {
  it('is tomorrow in Home Assistant\'s zone', () => {
    // 23:30 UTC is already the 24th in Oslo
    expect(earliestSnoozeDate({ now: new Date('2026-11-23T23:30:00Z'), timeZone: 'Europe/Oslo' })).toBe('2026-11-25');
  });
});

describe('skippedDueUpdate', () => {
  it('moves one interval on from the old due, also when that is in the past', () => {
    expect(skippedDueUpdate('2026-11-20', 14, clock)).toEqual({ due_date: '2026-12-04' });
    expect(skippedDueUpdate('2026-11-20T10:00:00+01:00', 14, clock)).toEqual({ due_datetime: '2026-12-04T09:00:00.000Z' });
  });

  it('counts from today for an undated item', () => {
    expect(skippedDueUpdate(null, 14, clock)).toEqual({ due_date: '2026-12-07' });
  });
});

describe('skipInterval', () => {
  it('is the interval on a schedule row and absent on a sensor row', () => {
    const care = careInfo({ water: 'sensor', fertilize: 'interval' });
    care.intervals.fertilize = 14;
    const rows = buildCareRows(input({
      care,
      attributes: problems('moisture'),
      items: [item('water', { due: '2026-11-23' }), item('fertilize', { due: '2026-11-23' })],
    }), clock);
    expect(skipInterval(row(rows, 'fertilize'))).toBe(14);
    expect(skipInterval(row(rows, 'water'))).toBeNull();
  });
});

describe('snoozedDueUpdate', () => {
  it('writes a date for a dated or undated item', () => {
    expect(snoozedDueUpdate('2026-11-20', 3, clock)).toEqual({ due_date: '2026-11-26' });
    expect(snoozedDueUpdate(null, 7, clock)).toEqual({ due_date: '2026-11-30' });
  });

  it('writes a datetime that keeps the time of day in the zone', () => {
    expect(snoozedDueUpdate('2026-11-20T10:00:00+01:00', 3, clock)).toEqual({ due_datetime: '2026-11-26T09:00:00.000Z' });
    expect(snoozedDueUpdate('2026-12-02T08:30:00Z', 1, clock)).toEqual({ due_datetime: '2026-12-03T08:30:00.000Z' });
  });

  it('keeps the wall-clock time across a summer time change', () => {
    const march = { now: new Date('2026-03-27T12:00:00+01:00'), timeZone: 'Europe/Oslo' };
    // 10:00 CET on the 27th stays 10:00 on the 30th, which is CEST
    expect(snoozedDueUpdate('2026-03-27T10:00:00+01:00', 3, march)).toEqual({ due_datetime: '2026-03-30T08:00:00.000Z' });
  });
});

describe('msUntilMidnight', () => {
  function at(iso: string, timeZone: string): Clock {
    return { now: new Date(iso), timeZone };
  }

  it('counts to midnight in the given zone, not the browser\'s', () => {
    expect(msUntilMidnight(at('2026-11-23T22:59:30Z', 'Europe/Oslo'))).toBe(30000);
    expect(msUntilMidnight(at('2026-11-23T22:59:30Z', 'UTC'))).toBe(3630000);
    expect(msUntilMidnight(at('2026-11-23T22:59:30Z', 'America/New_York'))).toBe(6 * 3600000 + 30000);
  });

  it('counts 25 hours on the day summer time ends', () => {
    expect(msUntilMidnight(at('2026-10-24T22:00:00Z', 'Europe/Oslo'))).toBe(25 * 3600000);
  });

  it('counts 23 hours on the day summer time starts', () => {
    expect(msUntilMidnight(at('2026-03-28T23:00:00Z', 'Europe/Oslo'))).toBe(23 * 3600000);
  });

  it('fires at midnight, not an hour later, on the day summer time ends far east of UTC', () => {
    // Auckland leaves summer time on 2026-04-05 at 03:00; midnight is still +13
    expect(msUntilMidnight(at('2026-04-04T00:00:00Z', 'Pacific/Auckland'))).toBe(11 * 3600000);
  });

  it('starts the day at the midnight the clock shows twice', () => {
    // Chile turns 00:00 back to 23:00 on 2026-04-05: the 5th starts at the second 00:00
    expect(msUntilMidnight(at('2026-04-04T15:00:00Z', 'America/Santiago'))).toBe(13 * 3600000);
  });

  it('skips a midnight that summer time jumps over', () => {
    // Chile moves 00:00 to 01:00 on 2026-09-06: the next day starts at 01:00
    expect(msUntilMidnight(at('2026-09-05T15:00:00Z', 'America/Santiago'))).toBe(13 * 3600000);
  });

  it('rejects an unknown zone', () => {
    expect(() => msUntilMidnight(at('2026-11-23T22:59:30Z', 'Mars/Olympus'))).toThrow();
  });
});

describe('initiallyExpanded', () => {
  it('is false for folded and compact', () => {
    expect(initiallyExpanded('compact')).toBe(false);
    expect(initiallyExpanded('folded')).toBe(false);
    expect(initiallyExpanded('full')).toBe(true);
    expect(initiallyExpanded(undefined)).toBe(true);
  });
});

describe('formatCareDate', () => {
  it('formats a date-only value as day and short month', () => {
    expect(formatCareDate('2026-12-02', 'en-GB', 'Europe/Oslo')).toBe('2 Dec');
  });

  it('formats a timestamp by its calendar day in the zone', () => {
    expect(formatCareDate('2026-12-02T23:30:00Z', 'en-GB', 'Europe/Oslo')).toBe('3 Dec');
    expect(formatCareDate('2026-12-02T23:30:00Z', 'en-GB', 'America/New_York')).toBe('2 Dec');
  });
});

describe('predictionDays', () => {
  it('counts calendar days until the predicted time', () => {
    expect(predictionDays('2026-11-26T08:00:00+01:00', clock)).toBe(3);
  });

  it('is zero when the prediction is already in the past', () => {
    expect(predictionDays('2026-11-20T08:00:00+01:00', clock)).toBe(0);
  });
});

describe('careDatesFromStates', () => {
  function withEvents(): CareInfo {
    return {
      ...careInfo(),
      events: {
        water: 'event.plant_004_watered',
        fertilize: 'event.plant_004_fertilized',
        repot: 'event.plant_004_repotted',
        prune: 'event.plant_004_pruned',
      },
      next_watering: 'sensor.plant_004_next_watering',
    };
  }

  it('takes last done and next watering from timestamp states', () => {
    const states = {
      'event.plant_004_watered': { state: '2026-11-20T08:15:00.000+00:00' },
      'event.plant_004_fertilized': { state: '2026-11-01T10:00:00.000+00:00' },
      'sensor.plant_004_next_watering': { state: '2026-11-26T06:00:00+00:00' },
    };
    expect(careDatesFromStates(withEvents(), states)).toEqual({
      lastDone: { water: '2026-11-20T08:15:00.000+00:00', fertilize: '2026-11-01T10:00:00.000+00:00' },
      nextWatering: '2026-11-26T06:00:00+00:00',
    });
  });

  it('ignores unknown and unavailable states', () => {
    const states = {
      'event.plant_004_watered': { state: 'unknown' },
      'event.plant_004_fertilized': { state: 'unavailable' },
      'sensor.plant_004_next_watering': { state: 'unavailable' },
    };
    expect(careDatesFromStates(withEvents(), states)).toEqual({ lastDone: {}, nextWatering: null });
  });

  it('has no dates without a care block', () => {
    expect(careDatesFromStates(null, {})).toEqual({ lastDone: {}, nextWatering: null });
  });

  it('has no next watering when plant names no sensor for it', () => {
    expect(careDatesFromStates(careInfo(), {})).toEqual({ lastDone: {}, nextWatering: null });
  });
});

describe('doneConfirmation', () => {
  function rowWith(overrides: Partial<CareRow>): CareRow {
    return {
      key: 'fertilize',
      alert: null,
      status: { kind: 'none' },
      lastDone: null,
      intervalDays: 14,
      texts: [],
      done: null,
      snooze: null,
      progress: null,
      reading: null,
      ...overrides,
    };
  }

  it('asks with the due date when an outlined Done is pressed before the due date', () => {
    const early = rowWith({ status: { kind: 'due', days: 9, date: '2026-12-02' }, done: { uids: ['a'], emphasis: 'outlined', sensor: false } });
    expect(doneConfirmation(early)).toEqual({ key: 'care_confirm_early', date: '2026-12-02' });
  });

  it('does not ask for a solid Done, nor without a Done', () => {
    const due = rowWith({ status: { kind: 'overdue', days: 3 }, done: { uids: ['a'], emphasis: 'solid', sensor: false } });
    expect(doneConfirmation(due)).toBeNull();
    expect(doneConfirmation(rowWith({ status: { kind: 'due_today' } }))).toBeNull();
  });

  it('asks whether to override the sensor, whatever the status', () => {
    const sensorDone = { uids: ['a'], emphasis: 'outlined' as const, sensor: true };
    const water = rowWith({ key: 'water', status: { kind: 'due_today' }, done: sensorDone });
    expect(doneConfirmation(water)).toEqual({ key: 'care_confirm_sensor_water', date: null });
    const fertilize = rowWith({ status: { kind: 'due', days: 2, date: '2026-11-25' }, done: sensorDone });
    expect(doneConfirmation(fertilize)).toEqual({ key: 'care_confirm_sensor_fertilize', date: null });
  });

  it('refuses an outlined schedule Done that has no due date to name', () => {
    const undated = rowWith({ status: { kind: 'none' }, done: { uids: ['a'], emphasis: 'outlined', sensor: false } });
    expect(() => doneConfirmation(undated)).toThrow(/due date/);
  });
});

describe('statusLabel', () => {
  it('has no label without a status', () => {
    expect(statusLabel({ kind: 'none' }, clock)).toBeNull();
  });

  it('says dry today for a prediction of zero days', () => {
    expect(statusLabel({ kind: 'prediction', at: '2026-11-23T20:00:00+01:00' }, clock))
      .toEqual({ key: 'care_status_prediction_today' });
  });

  it('uses the singular for a prediction of one day', () => {
    expect(statusLabel({ kind: 'prediction', at: '2026-11-24T08:00:00+01:00' }, clock))
      .toEqual({ key: 'care_status_prediction_one', date: '2026-11-24T08:00:00+01:00' });
  });

  it('counts days for a longer prediction', () => {
    expect(statusLabel({ kind: 'prediction', at: '2026-11-26T08:00:00+01:00' }, clock))
      .toEqual({ key: 'care_status_prediction', n: 3, date: '2026-11-26T08:00:00+01:00' });
  });

  it('says tomorrow for a due date one day away', () => {
    expect(statusLabel({ kind: 'due', days: 1, date: '2026-11-24' }, clock))
      .toEqual({ key: 'care_status_due_tomorrow', date: '2026-11-24' });
  });

  it('counts days for a later due date', () => {
    expect(statusLabel({ kind: 'due', days: 9, date: '2026-12-02' }, clock))
      .toEqual({ key: 'care_status_due', n: 9, date: '2026-12-02' });
  });

  it('says due today', () => {
    expect(statusLabel({ kind: 'due_today' }, clock)).toEqual({ key: 'care_status_due_today' });
  });

  it('counts overdue days, with a singular for one', () => {
    expect(statusLabel({ kind: 'overdue', days: 3 }, clock)).toEqual({ key: 'care_status_overdue', n: 3 });
    expect(statusLabel({ kind: 'overdue', days: 1 }, clock)).toEqual({ key: 'care_status_overdue_one' });
  });
});

describe('readingsFromPlantInfo', () => {
  it('takes moisture and conductivity readings from the plant info', () => {
    const result = {
      moisture: { current: 18, min: 15, max: 60, unit_of_measurement: '%', icon: 'mdi:water', sensor: 'sensor.m' },
      conductivity: { current: '164', min: 350, max: 2000, unit_of_measurement: 'μS/cm', icon: 'mdi:spa', sensor: 'sensor.c' },
      temperature: { current: 21, min: 10, max: 30, unit_of_measurement: '°C', icon: 'mdi:t', sensor: 'sensor.t' },
    };
    expect(readingsFromPlantInfo(result)).toEqual({
      moisture: { current: 18, min: 15, max: 60, unit: '%' },
      conductivity: { current: 164, min: 350, max: 2000, unit: 'μS/cm' },
    });
  });

  it('has no reading for a sensor the plant does not have', () => {
    expect(readingsFromPlantInfo({})).toEqual({});
  });

  it('drops a reading whose numbers do not parse', () => {
    const result = {
      moisture: { current: 'unavailable', min: 15, max: 60, unit_of_measurement: '%' },
      conductivity: { current: 164, min: null, max: 2000, unit_of_measurement: 'μS/cm' },
    };
    expect(readingsFromPlantInfo(result)).toEqual({});
  });
});

describe('readings on rows', () => {
  it('shows moisture on Water and conductivity on Fertilize', () => {
    const rows = buildCareRows(input({
      readings: {
        moisture: { current: 18, min: 15, max: 60, unit: '%' },
        conductivity: { current: 164, min: 350, max: 2000, unit: 'μS/cm' },
      },
    }), clock);
    expect(row(rows, 'water').reading).toEqual({ value: 18, min: 15, unit: '%', barFraction: 3 / 45 });
    expect(row(rows, 'fertilize').reading).toEqual({ value: 164, min: 350, unit: 'μS/cm', barFraction: 0 });
    expect(row(rows, 'repot').reading).toBeNull();
  });

  it('has no reading without the sensor', () => {
    expect(row(buildCareRows(input(), clock), 'water').reading).toBeNull();
  });

  it('clamps the bar fraction at both ends', () => {
    const above = buildCareRows(input({ readings: { moisture: { current: 80, min: 15, max: 60, unit: '%' } } }), clock);
    const below = buildCareRows(input({ readings: { moisture: { current: 5, min: 15, max: 60, unit: '%' } } }), clock);
    expect(row(above, 'water').reading?.barFraction).toBe(1);
    expect(row(below, 'water').reading?.barFraction).toBe(0);
  });

  it('has no bar when min and max leave no range', () => {
    const flat = buildCareRows(input({ readings: { moisture: { current: 20, min: 20, max: 20, unit: '%' } } }), clock);
    expect(row(flat, 'water').reading?.barFraction).toBeNull();
  });
});

describe('rowKeysFromShowCare', () => {
  it('shows every area when show_care is omitted', () => {
    expect(rowKeysFromShowCare(undefined)).toEqual(new Set(['water', 'fertilize', 'repot', 'prune', 'light', 'soil']));
  });

  it('shows every area when show_care is null', () => {
    expect(rowKeysFromShowCare(null)).toEqual(rowKeysFromShowCare(undefined));
  });

  it('shows every area when show_care is an empty list', () => {
    expect(rowKeysFromShowCare([])).toEqual(rowKeysFromShowCare(undefined));
  });

  it('rejects a show_care that is not a list', () => {
    expect(() => rowKeysFromShowCare('care_watering')).toThrow(/show_care must be a list of: care_watering, .*care_soil/);
  });

  it('shows only the chosen areas', () => {
    expect(rowKeysFromShowCare(['care_watering', 'care_repotting'])).toEqual(new Set(['water', 'repot']));
  });

  it('ignores the order of the config', () => {
    expect(rowKeysFromShowCare(['care_soil', 'care_fertilization', 'care_sunlight']))
      .toEqual(rowKeysFromShowCare(['care_fertilization', 'care_sunlight', 'care_soil']));
  });

  it('rejects an unknown value and names it', () => {
    expect(() => rowKeysFromShowCare(['care_watering', 'care_misting'])).toThrow(/care_misting/);
  });

  it('rejects a name that only exists on plain objects', () => {
    expect(() => rowKeysFromShowCare(['toString'])).toThrow(/toString/);
  });

  it('lists the valid values when rejecting', () => {
    expect(() => rowKeysFromShowCare(['care_misting'])).toThrow(/care_watering.*care_soil/);
  });
});

describe('careHeaderDisplayType', () => {
  it('uses the compact header only for compact', () => {
    expect(careHeaderDisplayType('compact')).toBe('compact');
    expect(careHeaderDisplayType('folded')).toBe('full');
    expect(careHeaderDisplayType('full')).toBe('full');
    expect(careHeaderDisplayType(undefined)).toBe('full');
  });
});

describe('nextCareRows', () => {
  function careRow(key: RowKey, status: CareRow['status'], alert: AlertLevel = null): CareRow {
    return {
      key,
      alert,
      status,
      lastDone: null,
      intervalDays: null,
      texts: [],
      done: null,
      snooze: null,
      progress: null,
      reading: null,
    };
  }

  it('puts the most overdue task first, then today, then the soonest due', () => {
    const rows = [
      careRow('water', { kind: 'due', days: 3, date: '2026-11-26' }),
      careRow('fertilize', { kind: 'overdue', days: 2 }),
      careRow('repot', { kind: 'overdue', days: 9 }),
      careRow('prune', { kind: 'due_today' }),
    ];
    expect(nextCareRows(rows, clock).map((r) => r.key)).toEqual(['repot', 'fertilize']);
  });

  it('shows at most two tasks', () => {
    const rows = [
      careRow('water', { kind: 'due', days: 1, date: '2026-11-24' }),
      careRow('fertilize', { kind: 'due', days: 2, date: '2026-11-25' }),
      careRow('prune', { kind: 'due', days: 3, date: '2026-11-26' }),
    ];
    expect(nextCareRows(rows, clock).map((r) => r.key)).toEqual(['water', 'fertilize']);
  });

  it('ranks a predicted watering by its days left', () => {
    const rows = [
      careRow('water', { kind: 'prediction', at: '2026-11-28T10:00:00+01:00' }),
      careRow('fertilize', { kind: 'due', days: 2, date: '2026-11-25' }),
    ];
    expect(nextCareRows(rows, clock).map((r) => r.key)).toEqual(['fertilize', 'water']);
  });

  it('ranks a problem without an item as due today', () => {
    const rows = buildCareRows(input({
      care: careInfo({ water: 'interval', fertilize: 'sensor' }),
      items: [item('water', { due: '2026-11-24' })],
      attributes: problems('conductivity'),
    }), clock);
    expect(nextCareRows(rows, clock).map((r) => r.key)).toEqual(['fertilize', 'water']);
  });

  it('keeps the row order for equally urgent tasks', () => {
    const rows = [careRow('water', { kind: 'due_today' }), careRow('fertilize', { kind: 'due_today' })];
    expect(nextCareRows(rows, clock).map((r) => r.key)).toEqual(['water', 'fertilize']);
  });

  it('leaves out rows with nothing to do, and the Light and Soil rows', () => {
    const rows = [
      careRow('water', { kind: 'none' }),
      careRow('light', { kind: 'none' }, 'error'),
      careRow('soil', { kind: 'none' }),
    ];
    expect(nextCareRows(rows, clock)).toEqual([]);
  });
});

describe('taskMarkerOf', () => {
  it('reads the slug and every plant of an item', () => {
    const shared = item('task:fill_cistern', {
      description: `Refill when the level is low\nplant.basil${SEP}task:fill_cistern\nplant.chili${SEP}task:fill_cistern`,
    });
    expect(taskMarkerOf(shared, SEP)).toEqual({ slug: 'fill_cistern', plants: ['plant.basil', 'plant.chili'] });
  });

  it('ignores built-in care types, other text and an empty slug', () => {
    expect(taskMarkerOf(item('water'), SEP)).toBeNull();
    expect(taskMarkerOf(item('x', { description: 'just a note' }), SEP)).toBeNull();
    expect(taskMarkerOf(item('task:'), SEP)).toBeNull();
  });

  it('keeps the first slug when lines disagree', () => {
    const mixed = item('task:a', { description: `${PLANT}${SEP}task:a\nplant.other${SEP}task:b` });
    expect(taskMarkerOf(mixed, SEP)).toEqual({ slug: 'a', plants: [PLANT] });
  });
});

describe('buildTaskRows', () => {
  const today = '2026-11-23';

  it('makes a row per open task of this plant, titled by its summary', () => {
    const rows = buildTaskRows(input({
      items: [item('task:fill_reservoir', { uid: 'r1', summary: 'Fill reservoir', due: today })],
    }), clock);
    expect(rows).toEqual([{
      key: 'task:fill_reservoir',
      alert: 'error',
      status: { kind: 'due_today' },
      lastDone: null,
      intervalDays: null,
      texts: [],
      done: { uids: ['r1'], emphasis: 'solid', sensor: false },
      snooze: { items: [{ uid: 'r1', due: today }], due: today },
      progress: null,
      reading: null,
      task: { slug: 'fill_reservoir', summary: 'Fill reservoir', plants: [PLANT] },
    }]);
  });

  it('asks before Done and offers no snooze when the task is far off', () => {
    const [far] = buildTaskRows(input({ items: [item('task:wipe', { due: '2026-12-10' })] }), clock);
    expect(far.alert).toBeNull();
    expect(far.done?.emphasis).toBe('outlined');
    expect(far.snooze).toBeNull();
  });

  it('treats an open task without a date as due now', () => {
    const [undated] = buildTaskRows(input({ items: [item('task:check')] }), clock);
    expect(undated.status).toEqual({ kind: 'due_today' });
    expect(undated.done?.emphasis).toBe('solid');
    expect(undated.snooze).toEqual({ items: [{ uid: 'uid-task:check', due: null }], due: '2026-11-23' });
  });

  it('treats a task with an undated item among dated ones as due now', () => {
    const items = [item('task:check', { uid: 'c1' }), item('task:check', { uid: 'c2', due: '2026-11-30' })];
    const [mixed] = buildTaskRows(input({ items }), clock);
    expect(mixed.status).toEqual({ kind: 'due_today' });
    expect(mixed.snooze).toEqual({ items: [{ uid: 'c1', due: null }, { uid: 'c2', due: '2026-11-30' }], due: '2026-11-23' });
  });

  it('leaves out other plants, completed tasks and built-in items, and needs a list', () => {
    const items = [
      item('task:other', { description: `plant.other${SEP}task:other` }),
      item('task:done', { status: 'completed', completed: '2026-11-20T10:00:00Z' }),
      item('water', { due: today }),
    ];
    expect(buildTaskRows(input({ items }), clock)).toEqual([]);
    expect(buildTaskRows(input({ items: [item('task:x')], care: careInfo({}, null) }), clock)).toEqual([]);
  });

  it('merges open items of one slug and records the last time it was done', () => {
    const items = [
      item('task:wipe', { uid: 'w1', due: '2026-11-25', summary: 'Wipe leaves' }),
      item('task:wipe', { uid: 'w2', due: '2026-11-21', summary: 'Wipe the leaves' }),
      item('task:wipe', { uid: 'w0', status: 'completed', completed: '2026-10-20T10:00:00Z' }),
    ];
    const [wipe] = buildTaskRows(input({ items }), clock);
    expect(wipe.status).toEqual({ kind: 'overdue', days: 2 });
    expect(wipe.done?.uids).toEqual(['w1', 'w2']);
    expect(wipe.task?.summary).toBe('Wipe the leaves');
    expect(wipe.lastDone).toBe('2026-10-20T10:00:00Z');
  });

  it('sorts tasks soonest first', () => {
    const items = [
      item('task:later', { uid: 'l', due: '2026-11-30' }),
      item('task:now', { uid: 'n', due: '2026-11-22' }),
    ];
    expect(buildTaskRows(input({ items }), clock).map((r) => r.key)).toEqual(['task:now', 'task:later']);
  });

  it('competes for the next-care slots with the built-in rows', () => {
    const [task] = buildTaskRows(input({ items: [item('task:fill', { due: '2026-11-21' })] }), clock);
    const water = { ...task, key: 'water' as const, task: undefined, status: { kind: 'due_today' as const } };
    expect(nextCareRows([water, task], clock).map((r) => r.key)).toEqual(['task:fill', 'water']);
  });
});

describe('completedToday', () => {
  it('takes the plant\'s items completed today in Home Assistant\'s zone', () => {
    const items = [
      // 23:30 UTC on the 22nd is already the 23rd in Oslo
      item('water', { uid: 'w', status: 'completed', completed: '2026-11-22T23:30:00Z' }),
      item('fertilize', { uid: 'f', status: 'completed', completed: '2026-11-22T22:30:00Z' }),
      item('prune', { uid: 'p', status: 'completed' }),
      item('repot', { uid: 'r', status: 'needs_action' }),
      { uid: 't', summary: 'Fill cistern', status: 'completed', completed: '2026-11-23T08:00:00Z', description: `${PLANT}${SEP}task:fill_cistern` } as TodoItem,
      { uid: 'o', summary: 'Water other', status: 'completed', completed: '2026-11-23T08:00:00Z', description: `plant.other${SEP}water` } as TodoItem,
    ];
    expect(completedToday(input({ items }), clock)).toEqual([
      { id: 'w', key: 'water', summary: null },
      { id: 't', key: 'task:fill_cistern', summary: 'Fill cistern' },
    ]);
  });
});

describe('nothingDue', () => {
  it('holds while every row is merely scheduled, not while a problem is snoozed', () => {
    const care = careInfo({ water: 'interval', fertilize: 'interval' });
    const scheduled = buildCareRows(input({ care, items: [item('water', { due: '2026-11-30' })] }), clock);
    expect(nothingDue(scheduled)).toBe(true);
    const snoozed = buildCareRows(input({ care, attributes: problems('moisture'), items: [item('water', { due: '2026-11-30' })] }), clock);
    expect(nothingDue(snoozed)).toBe(false);
  });
});
