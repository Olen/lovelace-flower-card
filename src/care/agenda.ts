import { AnyRowKey, CARE_TYPES, CompletedCare, CareRow, CareType, Clock, daysUntilCare, isTaskKey, rowKeysFromShowCare } from './model';

export interface RegistryEntity {
  area_id?: string | null;
  device_id?: string | null;
  labels?: string[];
}

export interface Registry {
  entities: Record<string, RegistryEntity | undefined>;
  devices: Record<string, { area_id?: string | null } | undefined>;
  areas: Record<string, { name: string; floor_id?: string | null } | undefined>;
}

export interface AgendaScope {
  area?: string;
  floor?: string;
  label?: string;
  exclude_label?: string;
}

export type GroupBy = 'due' | 'area';
export const GROUP_BY_VALUES: GroupBy[] = ['due', 'area'];
export const DEFAULT_DAYS = 7;

export interface AgendaTask {
  plant: string;
  name: string;
  names: string[];   // every plant in scope a shared custom task belongs to, in order
  area: string | null;
  row: CareRow;
  days: number;
}

// Overdue tasks sit in Today, most overdue first: both need doing now
export type DueGroupKey = 'today' | 'tomorrow' | 'week';
export const DUE_GROUPS: DueGroupKey[] = ['today', 'tomorrow', 'week'];

export interface AgendaGroup {
  key: string;
  tasks: AgendaTask[];
}

export interface GroupedAgenda {
  groups: AgendaGroup[];
  later: AgendaTask[];
}

/** The plant's own area, else its device's area. */
export function plantArea(entityId: string, registry: Registry): string | null {
  const entity = registry.entities[entityId];
  if (entity === undefined) {
    return null;
  }
  if (entity.area_id) {
    return entity.area_id;
  }
  if (entity.device_id) {
    return registry.devices[entity.device_id]?.area_id ?? null;
  }
  return null;
}

function inScope(entityId: string, registry: Registry, scope: AgendaScope): boolean {
  const labels = registry.entities[entityId]?.labels ?? [];
  if (scope.exclude_label && labels.includes(scope.exclude_label)) {
    return false;
  }
  if (scope.label && !labels.includes(scope.label)) {
    return false;
  }
  const area = plantArea(entityId, registry);
  if (scope.area && area !== scope.area) {
    return false;
  }
  if (scope.floor) {
    const floor = area === null ? null : registry.areas[area]?.floor_id ?? null;
    if (floor !== scope.floor) {
      return false;
    }
  }
  return true;
}

export function plantsInScope(entityIds: string[], registry: Registry, scope: AgendaScope): string[] {
  return entityIds.filter((entityId) => entityId.startsWith('plant.') && inScope(entityId, registry, scope));
}

/** Light and Soil are advice, not tasks, so the agenda's `show_care` only takes the care types. */
export function agendaCareTypes(showCare: unknown): Set<CareType> {
  return rowKeysFromShowCare(showCare, CARE_TYPES) as Set<CareType>;
}

export interface AgendaConfigInput {
  group_by?: unknown;
  days?: unknown;
  show_care?: unknown;
}

export function validateAgendaOptions(config: AgendaConfigInput): void {
  if (config.group_by !== undefined && !GROUP_BY_VALUES.includes(config.group_by as GroupBy)) {
    throw new Error(`Unknown group_by "${config.group_by}"; use one of: ${GROUP_BY_VALUES.join(', ')}`);
  }
  if (config.days !== undefined && (!Number.isInteger(config.days) || (config.days as number) < 1)) {
    throw new Error(`days must be a whole number of at least 1, not "${config.days}"`);
  }
  agendaCareTypes(config.show_care);
}

export interface PlantRows {
  plant: string;
  name: string;
  area: string | null;
  rows: CareRow[];
}

function careIndex(row: CareRow): number {
  if (isTaskKey(row.key)) {
    return CARE_TYPES.length;
  }
  return CARE_TYPES.indexOf(row.key as CareType);
}

/** A custom task shared by several plants is one to-do item: same key, same items. */
function sharedTaskKey(row: CareRow): string | null {
  if (!isTaskKey(row.key) || row.done === null) {
    return null;
  }
  return `${row.key}|${[...row.done.uids].sort().join(',')}`;
}

function compareTasks(a: AgendaTask, b: AgendaTask): number {
  if (a.days !== b.days) {
    return a.days - b.days;
  }
  if (careIndex(a.row) !== careIndex(b.row)) {
    return careIndex(a.row) - careIndex(b.row);
  }
  return a.name.localeCompare(b.name);
}

interface PlantRow {
  plant: PlantRows;
  row: CareRow;
}

/** The marker's order first (every plant of the item has the same list), then by name. */
function compareSharers(a: PlantRow, b: PlantRow): number {
  const order = a.row.task?.plants ?? [];
  const indexA = order.indexOf(a.plant.plant);
  const indexB = order.indexOf(b.plant.plant);
  if (indexA !== -1 && indexB !== -1 && indexA !== indexB) {
    return indexA - indexB;
  }
  return a.plant.name.localeCompare(b.plant.name);
}

function taskOf(sharers: PlantRow[], clock: Clock): AgendaTask | null {
  const ordered = [...sharers].sort(compareSharers);
  const { plant, row } = ordered[0];
  const days = daysUntilCare(row, clock);
  if (days === null) {
    return null;
  }
  return { plant: plant.plant, name: plant.name, names: ordered.map((sharer) => sharer.plant.name), area: plant.area, row, days };
}

/** Every care task of the given plants, soonest first; a shared custom task is listed once, under its first plant. */
export function agendaTasks(
  plants: PlantRows[],
  careTypes: Set<CareType>,
  showPredictions: boolean,
  showTasks: boolean,
  clock: Clock,
): AgendaTask[] {
  const own: PlantRow[] = [];
  const shared = new Map<string, PlantRow[]>();
  for (const plant of plants) {
    for (const row of plant.rows) {
      const wanted = isTaskKey(row.key) ? showTasks : careTypes.has(row.key as CareType);
      if (!wanted) {
        continue;
      }
      if (row.status.kind === 'prediction' && !showPredictions) {
        continue;
      }
      const sharedKey = sharedTaskKey(row);
      if (sharedKey === null) {
        own.push({ plant, row });
      } else {
        shared.set(sharedKey, [...(shared.get(sharedKey) ?? []), { plant, row }]);
      }
    }
  }
  const tasks: AgendaTask[] = [];
  for (const sharers of [...own.map((single) => [single]), ...shared.values()]) {
    const task = taskOf(sharers, clock);
    if (task !== null) {
      tasks.push(task);
    }
  }
  return tasks.sort(compareTasks);
}

export function dueGroup(days: number): DueGroupKey {
  if (days <= 0) {
    return 'today';
  }
  if (days === 1) {
    return 'tomorrow';
  }
  return 'week';
}

/** The tasks beyond the horizon: folded into "N more later". */
export function laterTasks(tasks: AgendaTask[], horizon: number): AgendaTask[] {
  return tasks.filter((task) => task.days > horizon);
}

function splitHorizon(tasks: AgendaTask[], horizon: number): { near: AgendaTask[]; later: AgendaTask[] } {
  return {
    near: tasks.filter((task) => task.days <= horizon),
    later: laterTasks(tasks, horizon),
  };
}

/** Groups sorted tasks into Today (with overdue) / Tomorrow / This week; empty groups are left out. */
export function groupByDue(tasks: AgendaTask[], horizon: number): GroupedAgenda {
  const { near, later } = splitHorizon(tasks, horizon);
  const groups: AgendaGroup[] = [];
  for (const key of DUE_GROUPS) {
    const inGroup = near.filter((task) => dueGroup(task.days) === key);
    if (inGroup.length > 0) {
      groups.push({ key, tasks: inGroup });
    }
  }
  return { groups, later };
}

/** One group per area, sorted by area name, plants without an area last (key ''). */
export function groupByArea(tasks: AgendaTask[], horizon: number, areaName: (areaId: string) => string): GroupedAgenda {
  const { near, later } = splitHorizon(tasks, horizon);
  const byArea = new Map<string, AgendaTask[]>();
  for (const task of near) {
    const key = task.area ?? '';
    const list = byArea.get(key) ?? [];
    list.push(task);
    byArea.set(key, list);
  }
  const named = [...byArea.keys()].filter((key) => key !== '');
  named.sort((a, b) => areaName(a).localeCompare(areaName(b)));
  const keys = byArea.has('') ? [...named, ''] : named;
  return { groups: keys.map((key) => ({ key, tasks: byArea.get(key) as AgendaTask[] })), later };
}

/** Schedule water tasks that are due or overdue: the ones "Water all" completes. */
export function bulkWaterTasks(tasks: AgendaTask[]): AgendaTask[] {
  return tasks.filter((task) => task.row.key === 'water' && task.row.done !== null && !task.row.done.sensor && task.days <= 0);
}

export interface AgendaSummary {
  todo: number;
  overdue: number;
}

/** Counts tasks within the horizon; predictions are not tasks. */
export function agendaSummary(tasks: AgendaTask[], horizon: number): AgendaSummary {
  const counted = tasks.filter((task) => task.days <= horizon && task.row.status.kind !== 'prediction');
  return { todo: counted.length, overdue: counted.filter((task) => task.days < 0).length };
}

/** The care-type chips, plus one for all custom tasks. */
export type FilterKind = CareType | 'task';
export const FILTER_KINDS: FilterKind[] = [...CARE_TYPES, 'task'];

export function filterKindOf(task: AgendaTask): FilterKind {
  return isTaskKey(task.row.key) ? 'task' : task.row.key as CareType;
}

export interface FilterChips {
  areas: string[];   // area ids, '' for no area; empty when there is only one area
  kinds: FilterKind[];
}

/** The chips the tasks offer: areas only when there is more than one, care kinds that are present. */
export function filterChips(tasks: AgendaTask[]): FilterChips {
  const areas = [...new Set(tasks.map((task) => task.area ?? ''))];
  const kinds = FILTER_KINDS.filter((kind) => tasks.some((task) => filterKindOf(task) === kind));
  return { areas: areas.length > 1 ? areas : [], kinds };
}

export interface AgendaFilter {
  area: string | null;
  care: FilterKind | null;
}

/** Applies the chosen chips; a choice whose chip is gone, or any choice while chips are off, is ignored. */
export function applyFilter(tasks: AgendaTask[], filter: AgendaFilter, enabled: boolean): AgendaTask[] {
  if (!enabled) {
    return tasks;
  }
  const chips = filterChips(tasks);
  const area = filter.area !== null && chips.areas.includes(filter.area) ? filter.area : null;
  const care = filter.care !== null && chips.kinds.includes(filter.care) ? filter.care : null;
  return tasks.filter((task) => {
    if (area !== null && (task.area ?? '') !== area) {
      return false;
    }
    if (care !== null && filterKindOf(task) !== care) {
      return false;
    }
    return true;
  });
}

export interface PlantCompleted {
  plant: string;
  name: string;
  completed: CompletedCare[];
}

/** Care completed today; a custom task shared by several plants is one item with every plant's name. */
export interface CompletedEntry {
  id: string;
  key: AnyRowKey;
  summary: string | null;
  plant: string;
  names: string[];
}

/** The care completed today that the agenda's config shows, in plant order, each listed once. */
export function completedTodayEntries(plants: PlantCompleted[], careTypes: Set<CareType>, showTasks: boolean): CompletedEntry[] {
  const entries = new Map<string, CompletedEntry>();
  for (const plant of plants) {
    for (const item of plant.completed) {
      const wanted = isTaskKey(item.key) ? showTasks : careTypes.has(item.key as CareType);
      if (!wanted) {
        continue;
      }
      const entry = entries.get(item.id);
      if (entry === undefined) {
        entries.set(item.id, { id: item.id, key: item.key, summary: item.summary, plant: plant.plant, names: [plant.name] });
      } else {
        entry.names.push(plant.name);
      }
    }
  }
  return [...entries.values()];
}
