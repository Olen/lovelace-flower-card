export type CareType = 'water' | 'fertilize' | 'repot' | 'prune';
export type RowKey = CareType | 'light' | 'soil';
export type TaskKey = `task:${string}`;
export type AnyRowKey = RowKey | TaskKey;
export type CareMode = 'sensor' | 'interval' | 'none';

export interface CareInfo {
  todo_list: string | null;
  modes: Record<CareType, CareMode>;
  intervals: Record<CareType, number>;
  events: Record<CareType, string>;
  next_watering: string | null;
  marker_separator: string;
  // Left out by older plants; the rows then read the to-do items' markers instead
  last_done?: Record<CareType, string | null>;
  open_items?: Record<CareType, OpenItem[] | null>;
}

/** An open to-do item: its uid and its due date or time, null when undated. */
export interface OpenItem {
  uid: string;
  due: string | null;
}

export interface TodoItem {
  uid: string;
  summary: string;
  status: 'needs_action' | 'completed';
  due?: string;
  description?: string;
  completed?: string;
}

export type RowStatus =
  | { kind: 'none' }
  | { kind: 'prediction'; at: string }
  | { kind: 'due'; days: number; date: string }
  // The plant reports a problem, but the open item is due later: someone moved it on purpose
  | { kind: 'snoozed'; days: number; date: string }
  | { kind: 'due_today' }
  | { kind: 'overdue'; days: number }
  // The plant still reports a problem, but the care was recorded lately: the sensor has not caught up yet
  | { kind: 'awaiting_sensor'; date: string };

/** Red for something to do now, yellow for a problem that has been snoozed. */
export type AlertLevel = 'error' | 'warning' | null;

export interface DoneAction {
  uids: string[];
  emphasis: 'outlined' | 'solid';
  /** The sensor normally closes this item, so Done always asks first. */
  sensor: boolean;
}

/** The open items a snooze moves, each from its own due; `due` is the earliest, the one the window was judged by. */
export interface SnoozeAction {
  items: OpenItem[];
  due: string | null;
}

export interface TaskInfo {
  slug: string;
  summary: string;
  plants: string[];
}

export interface CareRow {
  key: AnyRowKey;
  alert: AlertLevel;
  status: RowStatus;
  lastDone: string | null;
  intervalDays: number | null;
  texts: string[];
  done: DoneAction | null;
  snooze: SnoozeAction | null;
  progress: number | null;
  reading: RowReading | null;
  task?: TaskInfo;
}

export type ReadingKind = 'moisture' | 'conductivity';

export interface Reading {
  current: number;
  min: number;
  max: number;
  unit: string;
}

export type Readings = Partial<Record<ReadingKind, Reading>>;

export interface RowReading {
  value: number;
  min: number;
  unit: string;
  barFraction: number | null;
}

export interface CareRowInput {
  plantEntityId: string;
  attributes: Record<string, unknown>;
  care: CareInfo | null;
  items: TodoItem[];
  lastDone: Partial<Record<CareType, string>>;
  nextWatering: string | null;
  readings: Readings;
}

export const SNOOZE_WINDOW_DAYS = 2;
// How long a sensor gets to show care before its problem is red again
export const SENSOR_CATCH_UP_DAYS = 1;

/** The built-in care types, in row order. */
export const CARE_TYPES: CareType[] = ['water', 'fertilize', 'repot', 'prune'];

export function isCareType(key: AnyRowKey): key is CareType {
  return (CARE_TYPES as string[]).includes(key);
}

/** The `show_care` config values and the rows they select, in row order. */
export const SHOW_CARE_ROWS: { value: string; row: RowKey }[] = [
  { value: 'care_watering', row: 'water' },
  { value: 'care_fertilization', row: 'fertilize' },
  { value: 'care_repotting', row: 'repot' },
  { value: 'care_pruning', row: 'prune' },
  { value: 'care_sunlight', row: 'light' },
  { value: 'care_soil', row: 'soil' },
];

export function showCareValueOf(row: RowKey): string {
  const found = SHOW_CARE_ROWS.find((entry) => entry.row === row);
  if (found === undefined) {
    throw new Error(`No show_care value selects the ${row} row`);
  }
  return found.value;
}

const TEXT_ATTRIBUTE: Record<RowKey, string | null> = {
  water: 'care_watering',
  fertilize: 'care_fertilization',
  repot: null,
  prune: 'care_pruning',
  light: 'care_sunlight',
  soil: 'care_soil',
};

const PROBLEM_ROW: Record<string, RowKey> = {
  moisture: 'water',
  conductivity: 'fertilize',
  illuminance: 'light',
  dli: 'light',
};

const READING_OF_ROW: Partial<Record<RowKey, ReadingKind>> = {
  water: 'moisture',
  fertilize: 'conductivity',
};

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86400000;

/** When a card renders, and the time zone whose calendar day counts as "today" (Home Assistant's). */
export interface Clock {
  now: Date;
  timeZone: string;
}

interface CalendarDate {
  year: number;
  month: number; // 1-12
  day: number;
}

interface WallClock extends CalendarDate {
  hour: number;
  minute: number;
  second: number;
}

const wallClockFormats = new Map<string, Intl.DateTimeFormat>();

function wallClockFormat(timeZone: string): Intl.DateTimeFormat {
  let format = wallClockFormats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    wallClockFormats.set(timeZone, format);
  }
  return format;
}

/** What a clock in the zone shows at the instant. */
function wallClockIn(instant: Date, timeZone: string): WallClock {
  const fields: Record<string, number> = {};
  for (const part of wallClockFormat(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') {
      fields[part.type] = Number(part.value);
    }
  }
  return { year: fields.year, month: fields.month, day: fields.day, hour: fields.hour, minute: fields.minute, second: fields.second };
}

function parseCalendarDate(value: string, timeZone: string): CalendarDate {
  if (DATE_ONLY.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return { year, month, day };
  }
  const parsed = new Date(value);
  if (isNaN(parsed.getTime())) {
    throw new Error(`Invalid date: ${value}`);
  }
  return wallClockIn(parsed, timeZone);
}

function isParsableDate(value: string): boolean {
  return DATE_ONLY.test(value) || !isNaN(new Date(value).getTime());
}

function withValidDates(item: TodoItem): TodoItem {
  const cleaned = { ...item };
  if (cleaned.due !== undefined && !isParsableDate(cleaned.due)) {
    console.warn(`Ignoring unparsable due date on to-do item ${item.uid}: ${item.due}`);
    delete cleaned.due;
  }
  if (cleaned.completed !== undefined && !isParsableDate(cleaned.completed)) {
    console.warn(`Ignoring unparsable completed date on to-do item ${item.uid}: ${item.completed}`);
    delete cleaned.completed;
  }
  return cleaned;
}

function calendarDay(date: CalendarDate): number {
  return Math.round(Date.UTC(date.year, date.month - 1, date.day) / MS_PER_DAY);
}

function todayOf(clock: Clock): CalendarDate {
  return wallClockIn(clock.now, clock.timeZone);
}

function dayOf(value: string, timeZone: string): number {
  return calendarDay(parseCalendarDate(value, timeZone));
}

function formatCalendarDay(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** How far the zone's clock is ahead of UTC at the instant, in whole seconds. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const wall = wallClockIn(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant tomorrow starts in the zone: 00:00, or the first minute after a midnight that summer time skips. */
export function nextMidnight(clock: Clock): Date {
  const today = todayOf(clock);
  const tomorrow = calendarDay(today) + 1;
  const wallMidnight = Date.UTC(today.year, today.month - 1, today.day + 1);
  const guess = wallMidnight - zoneOffsetMs(new Date(wallMidnight), clock.timeZone);
  const corrected = wallMidnight - zoneOffsetMs(new Date(guess), clock.timeZone);
  // The two differ when a DST change falls between them; either may be the one on tomorrow's date
  const candidates = [guess, corrected].sort((a, b) => a - b).map((ms) => new Date(ms));
  const onTomorrow = candidates.filter((candidate) => calendarDay(wallClockIn(candidate, clock.timeZone)) === tomorrow);
  const atMidnight = onTomorrow.find((candidate) => {
    const wall = wallClockIn(candidate, clock.timeZone);
    return wall.hour === 0 && wall.minute === 0;
  });
  const start = atMidnight ?? onTomorrow[0];
  if (start === undefined) {
    throw new Error(`No day after ${clock.now.toISOString()} in ${clock.timeZone}`);
  }
  return start;
}

export function careOfItem(item: TodoItem, plantEntityId: string, separator: string): CareType | null {
  if (!item.description) {
    return null;
  }
  const lines = item.description.split('\n').map((line) => line.trim());
  for (const careType of CARE_TYPES) {
    if (lines.includes(`${plantEntityId}${separator}${careType}`)) {
      return careType;
    }
  }
  return null;
}

export function dueInDays(due: string, clock: Clock): number {
  return dayOf(due, clock.timeZone) - calendarDay(todayOf(clock));
}

export function progressFraction(lastDone: string | null, due: string | null, clock: Clock): number | null {
  if (lastDone === null || due === null) {
    return null;
  }
  const start = dayOf(lastDone, clock.timeZone);
  const end = dayOf(due, clock.timeZone);
  const today = calendarDay(todayOf(clock));
  if (today >= end || end <= start) {
    return 1;
  }
  return Math.max(0, (today - start) / (end - start));
}

export function snoozedDue(currentDue: string | null, days: number, clock: Clock): string {
  const today = calendarDay(todayOf(clock));
  const base = currentDue === null ? today : Math.max(today, dayOf(currentDue, clock.timeZone));
  return formatCalendarDay(base + days);
}

/** The instant the zone's clock shows the wall-clock time. */
function instantOf(wall: WallClock, timeZone: string): Date {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const guess = asUtc - zoneOffsetMs(new Date(asUtc), timeZone);
  return new Date(asUtc - zoneOffsetMs(new Date(guess), timeZone));
}

export type DueUpdate = { due_date: string } | { due_datetime: string };

/** What `todo.update_item` gets to move an item to the date: a date for a dated item, a datetime keeping the time for a timed one. */
export function dueUpdateOn(currentDue: string | null, date: string, clock: Clock): DueUpdate {
  if (!DATE_ONLY.test(date)) {
    throw new Error(`Not a date: ${date}`);
  }
  if (currentDue === null || DATE_ONLY.test(currentDue)) {
    return { due_date: date };
  }
  const [year, month, day] = date.split('-').map(Number);
  const time = wallClockIn(new Date(currentDue), clock.timeZone);
  return { due_datetime: instantOf({ ...time, year, month, day }, clock.timeZone).toISOString() };
}

export function snoozedDueUpdate(currentDue: string | null, days: number, clock: Clock): DueUpdate {
  return dueUpdateOn(currentDue, snoozedDue(currentDue, days, clock), clock);
}

/** Skip keeps the schedule: the item moves one interval on from its old due, not from today. */
export function skippedDueUpdate(currentDue: string | null, intervalDays: number, clock: Clock): DueUpdate {
  const base = currentDue === null ? calendarDay(todayOf(clock)) : dayOf(currentDue, clock.timeZone);
  return dueUpdateOn(currentDue, formatCalendarDay(base + intervalDays), clock);
}

/** The interval Skip moves the row by; only rows on a schedule have one. */
export function skipInterval(row: CareRow): number | null {
  if (row.snooze === null || row.intervalDays === null || row.intervalDays <= 0) {
    return null;
  }
  return row.intervalDays;
}

/** Today in the clock's zone, as YYYY-MM-DD. */
export function todayDate(clock: Clock): string {
  return formatCalendarDay(calendarDay(todayOf(clock)));
}

/** A date Done can be given: a full YYYY-MM-DD, not after today. */
export function isDoneDate(value: string, today: string): boolean {
  return DATE_ONLY.test(value) && value <= today;
}

/** The earliest date a snooze can pick: tomorrow, as a snooze to today would leave the row red. */
export function earliestSnoozeDate(clock: Clock): string {
  return formatCalendarDay(calendarDay(todayOf(clock)) + 1);
}

export function msUntilMidnight(clock: Clock): number {
  return nextMidnight(clock).getTime() - clock.now.getTime();
}

export function formatCareDate(value: string, language: string, timeZone: string): string {
  const date = parseCalendarDate(value, timeZone);
  return new Date(date.year, date.month - 1, date.day).toLocaleDateString(language, { day: 'numeric', month: 'short' });
}

export function predictionDays(at: string, clock: Clock): number {
  return Math.max(0, dueInDays(at, clock));
}

export interface CareDates {
  lastDone: Partial<Record<CareType, string>>;
  nextWatering: string | null;
}

function timestampState(states: Record<string, { state: string }>, entityId: string | null): string | null {
  if (entityId === null) {
    return null;
  }
  const state = states[entityId]?.state;
  if (state === undefined || !isParsableDate(state)) {
    return null;
  }
  return state;
}

export function careDatesFromStates(care: CareInfo | null, states: Record<string, { state: string }>): CareDates {
  const dates: CareDates = { lastDone: {}, nextWatering: null };
  if (care === null) {
    return dates;
  }
  for (const careType of CARE_TYPES) {
    const lastDone = timestampState(states, care.events[careType]);
    if (lastDone !== null) {
      dates.lastDone[careType] = lastDone;
    }
  }
  dates.nextWatering = timestampState(states, care.next_watering);
  return dates;
}

/** The question to ask before completing the row: a localisation key and the date it names. */
export interface DoneConfirmation {
  key: string;
  date: string | null;
}

export function doneConfirmation(row: CareRow): DoneConfirmation | null {
  if (row.done === null) {
    return null;
  }
  if (row.done.sensor) {
    if (row.key !== 'water' && row.key !== 'fertilize') {
      throw new Error(`No sensor closes the ${row.key} row`);
    }
    return { key: `care_confirm_sensor_${row.key}`, date: null };
  }
  if (row.done.emphasis === 'solid') {
    return null;
  }
  if (row.status.kind !== 'due' && row.status.kind !== 'snoozed') {
    throw new Error(`An outlined Done on the ${row.key} row needs a due date`);
  }
  return { key: 'care_confirm_early', date: row.status.date };
}

export interface StatusLabel {
  key: string;
  n?: number;
  date?: string;
}

export function statusLabel(status: RowStatus, clock: Clock): StatusLabel | null {
  switch (status.kind) {
    case 'none':
      return null;
    case 'prediction': {
      const days = predictionDays(status.at, clock);
      if (days === 0) {
        return { key: 'care_status_prediction_today' };
      }
      if (days === 1) {
        return { key: 'care_status_prediction_one', date: status.at };
      }
      return { key: 'care_status_prediction', n: days, date: status.at };
    }
    case 'due':
      if (status.days === 1) {
        return { key: 'care_status_due_tomorrow', date: status.date };
      }
      return { key: 'care_status_due', n: status.days, date: status.date };
    case 'snoozed':
      return { key: 'care_status_snoozed', date: status.date };
    case 'awaiting_sensor':
      return { key: 'care_status_awaiting_sensor', date: status.date };
    case 'due_today':
      return { key: 'care_status_due_today' };
    case 'overdue':
      if (status.days === 1) {
        return { key: 'care_status_overdue_one' };
      }
      return { key: 'care_status_overdue', n: status.days };
  }
}

const ALL_ROW_KEYS: RowKey[] = SHOW_CARE_ROWS.map((entry) => entry.row);

/** The rows a `show_care` config selects; `allowed` narrows the accepted rows (the agenda lists care types only). */
export function rowKeysFromShowCare(showCare: unknown, allowed: RowKey[] = ALL_ROW_KEYS): Set<RowKey> {
  const valid = allowed.map(showCareValueOf).join(', ');
  // The editor writes [] when every chip is cleared; a bare `show_care:` in YAML is null
  if (showCare === undefined || showCare === null || (Array.isArray(showCare) && showCare.length === 0)) {
    return new Set(allowed);
  }
  if (!Array.isArray(showCare)) {
    throw new Error(`show_care must be a list of: ${valid}`);
  }
  const keys = new Set<RowKey>();
  for (const value of showCare) {
    const entry = SHOW_CARE_ROWS.find((candidate) => candidate.value === value);
    if (entry === undefined || !allowed.includes(entry.row)) {
      throw new Error(`Unknown show_care value "${value}". Valid values: ${valid}`);
    }
    keys.add(entry.row);
  }
  return keys;
}

export function initiallyExpanded(displayType: string | undefined): boolean {
  return displayType !== 'compact' && displayType !== 'folded';
}

/** `folded` keeps the full header; only `compact` uses the small one. */
export function careHeaderDisplayType(displayType: string | undefined): 'full' | 'compact' {
  return displayType === 'compact' ? 'compact' : 'full';
}

function textsOf(key: RowKey, attributes: Record<string, unknown>): string[] {
  const attribute = TEXT_ATTRIBUTE[key];
  if (attribute === null) {
    return [];
  }
  const value = attributes[attribute];
  if (typeof value === 'string' && value.trim() !== '') {
    return [value];
  }
  return [];
}

type ProblemLevel = 'Low' | 'High';

function problemLevels(attributes: Record<string, unknown>): Map<RowKey, ProblemLevel> {
  const rows = new Map<RowKey, ProblemLevel>();
  const problems = attributes['problems'];
  if (!Array.isArray(problems)) {
    return rows;
  }
  for (const problem of problems as { sensor_type?: string; status?: string }[]) {
    const row = PROBLEM_ROW[problem.sensor_type ?? ''];
    if (!row) {
      continue;
    }
    // Older plants omit status; they only reported a problem when care was due.
    const level: ProblemLevel = problem.status === 'High' ? 'High' : 'Low';
    if (rows.get(row) === 'Low') {
      continue;
    }
    rows.set(row, level);
  }
  return rows;
}

function newestCompleted(items: TodoItem[]): string | null {
  let newest: string | null = null;
  for (const item of items) {
    if (!item.completed) {
      continue;
    }
    if (newest === null || new Date(item.completed).getTime() > new Date(newest).getTime()) {
      newest = item.completed;
    }
  }
  return newest;
}

function statusOfDue(due: string, clock: Clock): RowStatus {
  const days = dueInDays(due, clock);
  if (days < 0) {
    return { kind: 'overdue', days: -days };
  }
  if (days === 0) {
    return { kind: 'due_today' };
  }
  const date = DATE_ONLY.test(due) ? due : formatCalendarDay(dayOf(due, clock.timeZone));
  return { kind: 'due', days, date };
}

/**
 * A low reading with no open item is due today, unless care was recorded and the sensor has not had time to show it.
 *
 * Moisture shows a watering at once. Fertilizer shows in the conductivity only once water reaches it,
 * so a fertilizing waits for the next watering (or is that watering).
 */
function problemStatus(key: CareType, input: CareRowInput, clock: Clock): RowStatus {
  const lastDone = careTypeState(key, input).lastDone;
  if (lastDone === null) {
    return { kind: 'due_today' };
  }
  const doneDay = dayOf(lastDone, clock.timeZone);
  const awaiting = { kind: 'awaiting_sensor', date: formatCalendarDay(doneDay) } as const;
  let showsFrom = doneDay;
  if (key === 'fertilize') {
    const lastWatered = careTypeState('water', input).lastDone;
    const wateredDay = lastWatered === null ? null : dayOf(lastWatered, clock.timeZone);
    if (wateredDay === null || wateredDay < doneDay) {
      // Not watered since: the sensor cannot see the fertilizer yet
      return awaiting;
    }
    showsFrom = wateredDay;
  }
  if (calendarDay(todayOf(clock)) - showsFrom > SENSOR_CATCH_UP_DAYS) {
    return { kind: 'due_today' };
  }
  return awaiting;
}

function alertLevelOf(status: RowStatus): AlertLevel {
  if (status.kind === 'overdue' || status.kind === 'due_today') {
    return 'error';
  }
  if (status.kind === 'snoozed' || status.kind === 'awaiting_sensor') {
    return 'warning';
  }
  return null;
}

/** The CSS classes for a row's band: `alert error` or `alert warning`. */
export function alertClasses(row: CareRow): string {
  return row.alert === null ? '' : `alert ${row.alert}`;
}

function openItemOf(item: TodoItem): OpenItem {
  return { uid: item.uid, due: item.due ?? null };
}

function withinSnoozeWindow(due: string, clock: Clock): boolean {
  return dueInDays(due, clock) <= SNOOZE_WINDOW_DAYS;
}

/** The earliest due of the open items. Plant always dates its items; an undated one was added by hand and is due today. */
function earliestDue(openItems: OpenItem[], clock: Clock): string | null {
  let earliest: string | null = null;
  for (const item of openItems) {
    const due = item.due ?? formatCalendarDay(calendarDay(todayOf(clock)));
    if (earliest === null || dayOf(due, clock.timeZone) < dayOf(earliest, clock.timeZone)) {
      earliest = due;
    }
  }
  return earliest;
}

function parsedNumber(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readingOf(raw: unknown): Reading | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const fields = raw as Record<string, unknown>;
  const current = parsedNumber(fields.current);
  const min = parsedNumber(fields.min);
  const max = parsedNumber(fields.max);
  if (current === null || min === null || max === null) {
    return null;
  }
  const unit = typeof fields.unit_of_measurement === 'string' ? fields.unit_of_measurement : '';
  return { current, min, max, unit };
}

export function readingsFromPlantInfo(result: Record<string, unknown>): Readings {
  const readings: Readings = {};
  for (const kind of ['moisture', 'conductivity'] as ReadingKind[]) {
    if (!(kind in result)) {
      continue;
    }
    const reading = readingOf(result[kind]);
    if (reading === null) {
      console.warn(`Ignoring unparsable ${kind} reading:`, result[kind]);
      continue;
    }
    readings[kind] = reading;
  }
  return readings;
}

function rowReading(key: RowKey, readings: Readings): RowReading | null {
  const kind = READING_OF_ROW[key];
  if (kind === undefined) {
    return null;
  }
  const reading = readings[kind];
  if (reading === undefined) {
    return null;
  }
  let barFraction: number | null = null;
  if (reading.max > reading.min) {
    const fraction = (reading.current - reading.min) / (reading.max - reading.min);
    barFraction = Math.min(1, Math.max(0, fraction));
  }
  return { value: reading.current, min: reading.min, unit: reading.unit, barFraction };
}

/** The open items and last-done day of one care type, as plant reports them. */
interface CareTypeState {
  openItems: OpenItem[];
  lastDone: string | null;
}

function withValidDue(item: OpenItem): OpenItem {
  if (item.due !== null && !isParsableDate(item.due)) {
    console.warn(`Ignoring unparsable due date on to-do item ${item.uid}: ${item.due}`);
    return { uid: item.uid, due: null };
  }
  return item;
}

function careTypeStateFromInfo(key: CareType, care: CareInfo): CareTypeState | null {
  if (care.open_items === undefined || care.last_done === undefined) {
    return null;
  }
  return {
    openItems: (care.open_items[key] ?? []).map(withValidDue),
    lastDone: care.last_done[key],
  };
}

/** For plants that do not report open items: the items carrying the care type's marker, and the event entity. */
function careTypeStateFromItems(key: CareType, input: CareRowInput, care: CareInfo): CareTypeState {
  const keyItems = care.todo_list === null
    ? []
    : input.items.filter((item) => careOfItem(item, input.plantEntityId, care.marker_separator) === key).map(withValidDates);
  const openItems = keyItems.filter((item) => item.status === 'needs_action').map(openItemOf);
  const completedItems = keyItems.filter((item) => item.status === 'completed');
  return { openItems, lastDone: input.lastDone[key] ?? newestCompleted(completedItems) };
}

function careTypeState(key: CareType, input: CareRowInput): CareTypeState {
  const care = input.care;
  if (care === null) {
    return { openItems: [], lastDone: null };
  }
  return careTypeStateFromInfo(key, care) ?? careTypeStateFromItems(key, input, care);
}

function buildCareTypeRow(
  key: CareType,
  input: CareRowInput,
  problems: Map<RowKey, ProblemLevel>,
  clock: Clock,
): { row: CareRow; hasOpenItems: boolean } {
  const care = input.care;
  const hasList = care !== null && care.todo_list !== null;
  const mode: CareMode = care === null ? 'none' : care.modes[key];
  const { openItems, lastDone } = careTypeState(key, input);
  const due = earliestDue(openItems, clock);
  const problem = problems.get(key);
  const lowProblem = problem === 'Low';
  const highProblem = problem === 'High';

  let status: RowStatus = { kind: 'none' };
  if (due !== null) {
    status = statusOfDue(due, clock);
    if (status.kind === 'due' && lowProblem) {
      status = { kind: 'snoozed', days: status.days, date: status.date };
    }
  } else if (lowProblem) {
    status = problemStatus(key, input, clock);
  } else if (key === 'water' && input.nextWatering !== null) {
    status = { kind: 'prediction', at: input.nextWatering };
  }

  const overdueOrToday = status.kind === 'overdue' || status.kind === 'due_today';
  const hasOpenItems = openItems.length > 0;
  const uids = openItems.map((item) => item.uid);

  let done: DoneAction | null = null;
  if (hasList && hasOpenItems && mode === 'interval') {
    done = { uids, emphasis: overdueOrToday ? 'solid' : 'outlined', sensor: false };
  } else if (hasList && hasOpenItems && mode === 'sensor') {
    done = { uids, emphasis: 'outlined', sensor: true };
  }

  let snooze: CareRow['snooze'] = null;
  if (hasList && due !== null && withinSnoozeWindow(due, clock)) {
    snooze = { items: openItems, due };
  }

  const row: CareRow = {
    key,
    alert: alertLevelOf(status) ?? (highProblem ? 'error' : null),
    status,
    lastDone,
    intervalDays: care !== null && mode === 'interval' ? care.intervals[key] : null,
    texts: textsOf(key, input.attributes),
    done,
    snooze,
    progress: mode === 'interval' ? progressFraction(lastDone, due, clock) : null,
    reading: rowReading(key, input.readings),
  };
  return { row, hasOpenItems };
}

function buildTextRow(key: 'light' | 'soil', input: CareRowInput, problems: Map<RowKey, ProblemLevel>): CareRow {
  return {
    key,
    alert: key === 'light' && problems.has('light') ? 'error' : null,
    status: { kind: 'none' },
    lastDone: null,
    intervalDays: null,
    texts: textsOf(key, input.attributes),
    done: null,
    snooze: null,
    progress: null,
    reading: null,
  };
}

function pruneVisible(row: CareRow, mode: CareMode, hasOpenItem: boolean): boolean {
  return row.texts.length > 0 || hasOpenItem || mode === 'interval' || row.lastDone !== null;
}

export function buildCareRows(input: CareRowInput, clock: Clock): CareRow[] {
  const problems = problemLevels(input.attributes);
  const rows: CareRow[] = [];

  for (const key of CARE_TYPES) {
    const { row, hasOpenItems } = buildCareTypeRow(key, input, problems, clock);
    if (key === 'prune') {
      const mode: CareMode = input.care === null ? 'none' : input.care.modes.prune;
      if (!pruneVisible(row, mode, hasOpenItems)) {
        continue;
      }
    }
    rows.push(row);
  }

  const light = buildTextRow('light', input, problems);
  if (light.texts.length > 0 || light.alert !== null) {
    rows.push(light);
  }
  const soil = buildTextRow('soil', input, problems);
  if (soil.texts.length > 0) {
    rows.push(soil);
  }
  return rows;
}

export const NEXT_CARE_LIMIT = 2;

/** Days until the row needs doing: negative when overdue, null when it has nothing to do. */
export function daysUntilCare(row: CareRow, clock: Clock): number | null {
  switch (row.status.kind) {
    case 'overdue':
      return -row.status.days;
    case 'due_today':
      return 0;
    case 'due':
    case 'snoozed':
      return row.status.days;
    case 'prediction':
      return predictionDays(row.status.at, clock);
    case 'awaiting_sensor':
    case 'none':
      return null;
  }
}

/** The most urgent care tasks, soonest first; rows that are equally urgent keep their order. */
export function nextCareRows(rows: CareRow[], clock: Clock): CareRow[] {
  const candidates: { row: CareRow; days: number }[] = [];
  for (const row of rows) {
    if (!isTaskKey(row.key) && !isCareType(row.key)) {
      continue;
    }
    const days = daysUntilCare(row, clock);
    if (days !== null) {
      candidates.push({ row, days });
    }
  }
  candidates.sort((a, b) => a.days - b.days);
  return candidates.slice(0, NEXT_CARE_LIMIT).map((candidate) => candidate.row);
}

export const TASK_PREFIX = 'task:';

export function isTaskKey(key: AnyRowKey): key is TaskKey {
  return key.startsWith(TASK_PREFIX);
}

export interface TaskMarker {
  slug: string;
  plants: string[];
}

/** The `plant.<id> · task:<slug>` lines of an item: its slug and every plant it belongs to. */
export function taskMarkerOf(item: TodoItem, separator: string): TaskMarker | null {
  if (!item.description || separator === '') {
    return null;
  }
  let slug: string | null = null;
  const plants: string[] = [];
  for (const rawLine of item.description.split('\n')) {
    const line = rawLine.trim();
    const at = line.indexOf(separator);
    if (at <= 0) {
      continue;
    }
    const entityId = line.slice(0, at);
    const care = line.slice(at + separator.length);
    if (!entityId.startsWith('plant.') || !care.startsWith(TASK_PREFIX) || care === TASK_PREFIX) {
      continue;
    }
    const lineSlug = care.slice(TASK_PREFIX.length);
    if (slug === null) {
      slug = lineSlug;
    }
    if (lineSlug === slug && !plants.includes(entityId)) {
      plants.push(entityId);
    }
  }
  return slug === null ? null : { slug, plants };
}

interface TaskGroup {
  slug: string;
  open: TodoItem[];
  completed: TodoItem[];
  plants: string[];
}

function taskGroups(input: CareRowInput): TaskGroup[] {
  const care = input.care;
  if (care === null || care.todo_list === null) {
    return [];
  }
  const groups = new Map<string, TaskGroup>();
  for (const rawItem of input.items) {
    const marker = taskMarkerOf(rawItem, care.marker_separator);
    if (marker === null || !marker.plants.includes(input.plantEntityId)) {
      continue;
    }
    const item = withValidDates(rawItem);
    const group = groups.get(marker.slug) ?? { slug: marker.slug, open: [], completed: [], plants: [] };
    if (item.status === 'needs_action') {
      group.open.push(item);
      for (const plant of marker.plants) {
        if (!group.plants.includes(plant)) {
          group.plants.push(plant);
        }
      }
    } else {
      group.completed.push(item);
    }
    groups.set(marker.slug, group);
  }
  return [...groups.values()].filter((group) => group.open.length > 0);
}

function summaryOf(openItems: TodoItem[], due: string | null): string {
  const first = openItems.find((item) => item.due === due) ?? openItems[0];
  return first.summary;
}

/** One row per custom task with open items for this plant, soonest first. */
export function buildTaskRows(input: CareRowInput, clock: Clock): CareRow[] {
  const rows: CareRow[] = [];
  for (const group of taskGroups(input)) {
    // A group always has open items, so it always has a due
    const open = group.open.map(openItemOf);
    const due = earliestDue(open, clock) as string;
    const status = statusOfDue(due, clock);
    const overdueOrToday = status.kind === 'overdue' || status.kind === 'due_today';
    const uids = group.open.map((item) => item.uid);
    rows.push({
      key: `${TASK_PREFIX}${group.slug}`,
      alert: alertLevelOf(status),
      status,
      lastDone: newestCompleted(group.completed),
      intervalDays: null,
      texts: [],
      done: { uids, emphasis: overdueOrToday ? 'solid' : 'outlined', sensor: false },
      snooze: withinSnoozeWindow(due, clock) ? { items: open, due } : null,
      progress: null,
      reading: null,
      task: { slug: group.slug, summary: summaryOf(group.open, due), plants: group.plants },
    });
  }
  return rows.sort((a, b) => (daysUntilCare(a, clock) ?? 0) - (daysUntilCare(b, clock) ?? 0));
}

/** Care given to the plant today in Home Assistant's zone. */
export interface CompletedCare {
  // The to-do item's uid; plant and care type for a built-in type read from plant's last_done
  id: string;
  key: AnyRowKey;
  // The item's own summary for a custom task; built-in types are titled by the card
  summary: string | null;
}

function completedKey(item: TodoItem, plantEntityId: string, separator: string): AnyRowKey | null {
  const careType = careOfItem(item, plantEntityId, separator);
  if (careType !== null) {
    return careType;
  }
  const marker = taskMarkerOf(item, separator);
  if (marker !== null && marker.plants.includes(plantEntityId)) {
    return `${TASK_PREFIX}${marker.slug}`;
  }
  return null;
}

function careTypesDoneToday(plantEntityId: string, lastDone: Record<CareType, string | null>, today: number, timeZone: string): CompletedCare[] {
  const completed: CompletedCare[] = [];
  for (const careType of CARE_TYPES) {
    const day = lastDone[careType];
    if (day !== null && dayOf(day, timeZone) === today) {
      completed.push({ id: `${plantEntityId}|${careType}`, key: careType, summary: null });
    }
  }
  return completed;
}

/** The plant's care done today: built-in types from plant's last_done, else (and custom tasks always) from items completed today. */
export function completedToday(input: CareRowInput, clock: Clock): CompletedCare[] {
  const care = input.care;
  if (care === null) {
    return [];
  }
  const today = calendarDay(todayOf(clock));
  const lastDone = care.last_done;
  const completed = lastDone === undefined ? [] : careTypesDoneToday(input.plantEntityId, lastDone, today, clock.timeZone);
  if (care.todo_list === null) {
    return completed;
  }
  for (const rawItem of input.items) {
    if (rawItem.status !== 'completed') {
      continue;
    }
    const item = withValidDates(rawItem);
    if (item.completed === undefined || dayOf(item.completed, clock.timeZone) !== today) {
      continue;
    }
    const key = completedKey(item, input.plantEntityId, care.marker_separator);
    if (key === null || (lastDone !== undefined && isCareType(key))) {
      continue;
    }
    completed.push({ id: item.uid, key, summary: isTaskKey(key) ? item.summary : null });
  }
  return completed;
}

/** Nothing to do now: no row is due, overdue, a problem, or a snoozed problem. */
export function nothingDue(rows: CareRow[]): boolean {
  return rows.every((row) => row.alert === null);
}
