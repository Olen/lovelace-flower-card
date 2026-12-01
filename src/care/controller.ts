import { HTMLTemplateResult, ReactiveController, ReactiveControllerHost, html, nothing } from 'lit';
import { UnsubscribeFunc } from 'home-assistant-js-websocket';
import {
    buildCareRows,
    buildTaskRows,
    careDatesFromStates,
    CareInfo,
    CareRow,
    Clock,
    doneConfirmation,
    DueUpdate,
    dueUpdateOn,
    formatCareDate,
    isCareType,
    isDoneDate,
    isTaskKey,
    msUntilMidnight,
    OpenItem,
    Readings,
    readingsFromPlantInfo,
    snoozedDueUpdate,
    skipInterval,
    skippedDueUpdate,
    statusLabel,
    TodoItem,
    todayDate,
} from './model';
import { HomeAssistantEntity } from '../types/flower-card-types';
import { getHassLanguage, HassLanguageContext, localize, localizeWith } from '../localize/localize';
import { careRowIcons, TASK_ICON } from '../utils/constants';

interface WebSocketMessage {
    type: string;
    [key: string]: unknown;
}

/** The parts of Home Assistant's `hass` object the care cards use. */
export interface CareHass extends HassLanguageContext {
    config: { time_zone: string };
    states: Record<string, HomeAssistantEntity>;
    services: Record<string, Record<string, unknown> | undefined>;
    connection: {
        subscribeMessage<Message>(callback: (message: Message) => void, message: WebSocketMessage): Promise<UnsubscribeFunc>;
    };
    callService(domain: string, service: string, data: Record<string, unknown>, target: Record<string, unknown>): Promise<unknown>;
    callWS<Result>(message: WebSocketMessage): Promise<Result>;
}

type CareHost = ReactiveControllerHost & { isConnected: boolean };

/** The clock the cards render with: now, in Home Assistant's time zone. */
export function careClock(hass: CareHass): Clock {
    const timeZone = hass.config.time_zone;
    if (!timeZone) {
        throw new Error('hass.config.time_zone is missing');
    }
    return { now: new Date(), timeZone };
}

interface TodoSubscriptionMessage {
    items: TodoItem[];
}

interface TodoListShare {
    items: TodoItem[];
    listeners: Set<() => void>;
    unsubscribe: Promise<UnsubscribeFunc>;
    // The latest subscribe was rejected; the next card to sync subscribes again for all listeners
    failed: boolean;
}

// One subscription per list for the whole page, shared by every card that shows it
const todoListShares = new Map<string, TodoListShare>();
const todoListsWarned = new Set<string>();

function openTodoList(hass: CareHass, list: string, cardName: string): TodoListShare {
    const share: TodoListShare = { items: [], listeners: new Set(), unsubscribe: Promise.resolve(() => undefined), failed: false };
    todoListShares.set(list, share);
    subscribeTodoList(hass, list, share, cardName);
    return share;
}

function subscribeTodoList(hass: CareHass, list: string, share: TodoListShare, cardName: string): void {
    share.failed = false;
    // The first message is the list as it is now, which the plant info just fetched has already read
    let firstMessage = true;
    const attempt = hass.connection.subscribeMessage<TodoSubscriptionMessage>(
        (message) => {
            // Messages for a list we have just left can still arrive before the unsubscribe lands
            if (todoListShares.get(list) !== share || share.unsubscribe !== attempt) {
                return;
            }
            todoListsWarned.delete(list);
            share.items = message.items;
            if (!firstMessage) {
                plantInfoCache.listChanged(hass, list, cardName);
            }
            firstMessage = false;
            for (const listener of share.listeners) {
                listener();
            }
        },
        { type: 'todo/item/subscribe', entity_id: list },
    );
    share.unsubscribe = attempt;
    attempt.catch((err: unknown) => {
        // Warn once per outage: the next sync tries again, and HA sends several updates a second while starting
        if (!todoListsWarned.has(list)) {
            todoListsWarned.add(list);
            console.warn(`${cardName}: Failed to subscribe to ${list}:`, err);
        }
        if (share.unsubscribe === attempt) {
            share.failed = true;
        }
    });
}

function closeTodoList(list: string, share: TodoListShare): void {
    todoListShares.delete(list);
    // A failed subscription has already been reported; there is nothing to undo
    share.unsubscribe.then((unsubscribe) => unsubscribe(), () => undefined);
}

/** Live items of the to-do lists one card shows; the subscriptions are shared with the other cards. */
export class TodoSubscriptions {
    private lists = new Set<string>();
    private cardName: string;
    private onChange: () => void;

    constructor(cardName: string, onChange: () => void) {
        this.cardName = cardName;
        this.onChange = onChange;
    }

    items(list: string): TodoItem[] {
        return todoListShares.get(list)?.items ?? [];
    }

    /** Listens to the lists in `wanted` and drops every other one; a list whose subscription failed is tried again. */
    sync(hass: CareHass, wanted: Set<string>): void {
        for (const list of [...this.lists]) {
            if (!wanted.has(list)) {
                this.release(list);
            }
        }
        for (const list of wanted) {
            this.acquire(hass, list);
        }
    }

    close(): void {
        for (const list of [...this.lists]) {
            this.release(list);
        }
    }

    private acquire(hass: CareHass, list: string): void {
        this.lists.add(list);
        let share = todoListShares.get(list);
        if (share === undefined) {
            share = openTodoList(hass, list, this.cardName);
        } else if (share.failed) {
            subscribeTodoList(hass, list, share, this.cardName);
        }
        share.listeners.add(this.onChange);
    }

    private release(list: string): void {
        this.lists.delete(list);
        const share = todoListShares.get(list);
        if (share === undefined) {
            return;
        }
        share.listeners.delete(this.onChange);
        if (share.listeners.size === 0) {
            closeTodoList(list, share);
        }
    }
}

export const PLANT_INFO_INTERVAL_MS = 60000;

/** The last `plant/get_info` result, if any, and whether the latest fetch failed. */
export interface PlantInfoUpdate {
    result: Record<string, unknown> | undefined;
    failed: boolean;
}

export type PlantInfoListener = (update: PlantInfoUpdate) => void;

interface PlantInfoReply {
    result: Record<string, unknown>;
}

interface PlantInfoEntry {
    result: Record<string, unknown> | undefined;
    failed: boolean;
    fetchedAt: number;
    fetching: boolean;
    // The list changed while a fetch was out, so its answer may predate the change
    stale: boolean;
    listeners: Set<PlantInfoListener>;
}

function todoListOf(result: Record<string, unknown> | undefined): string | null {
    const care = result?.care as CareInfo | null | undefined;
    return care?.todo_list ?? null;
}

/** `plant/get_info` results shared by every card showing a plant, fetched at most once per max age and whenever its list changes. */
export class PlantInfoCache {
    private entries = new Map<string, PlantInfoEntry>();

    /** The listener gets the cached state at once if a fetch has answered, then every new one. */
    listen(plant: string, listener: PlantInfoListener): void {
        const entry = this.entry(plant);
        entry.listeners.add(listener);
        if (entry.result !== undefined || entry.failed) {
            listener({ result: entry.result, failed: entry.failed });
        }
    }

    /** The plant is forgotten with its last listener, so a card added later starts fresh. */
    unlisten(plant: string, listener: PlantInfoListener): void {
        const entry = this.entries.get(plant);
        if (entry === undefined) {
            return;
        }
        entry.listeners.delete(listener);
        if (entry.listeners.size === 0) {
            this.entries.delete(plant);
        }
    }

    /** Fetches the plant's info for its listeners unless a fetch is out or the last one is younger than the max age. */
    refresh(hass: CareHass, plant: string, cardName: string, maxAgeMs: number = PLANT_INFO_INTERVAL_MS): void {
        const entry = this.entries.get(plant);
        // Nobody listens (a card not on the page yet), so nothing would ever release the entry
        if (entry === undefined) {
            return;
        }
        if (entry.fetching || Date.now() <= entry.fetchedAt + maxAgeMs) {
            return;
        }
        this.fetch(hass, plant, entry, cardName);
    }

    /** Fetches again every plant whose care items are in the list, as the answer reads the list. */
    listChanged(hass: CareHass, list: string, cardName: string): void {
        for (const [plant, entry] of this.entries) {
            if (todoListOf(entry.result) === list) {
                this.fetch(hass, plant, entry, cardName);
            }
        }
    }

    private fetch(hass: CareHass, plant: string, entry: PlantInfoEntry, cardName: string): void {
        // One fetch at a time per plant, so an older answer can never land after a newer one
        if (entry.fetching) {
            entry.stale = true;
            return;
        }
        entry.fetching = true;
        entry.fetchedAt = Date.now();
        hass.callWS<PlantInfoReply>({ type: 'plant/get_info', entity_id: plant }).then(
            (reply) => {
                entry.result = reply.result;
                this.answered(hass, plant, entry, false, cardName);
            },
            (err: unknown) => {
                console.warn(`${cardName}: Failed to fetch data for ${plant}:`, err);
                this.answered(hass, plant, entry, true, cardName);
            },
        );
    }

    private answered(hass: CareHass, plant: string, entry: PlantInfoEntry, failed: boolean, cardName: string): void {
        entry.fetching = false;
        this.announce(plant, entry, failed);
        if (entry.stale && this.entries.get(plant) === entry) {
            entry.stale = false;
            this.fetch(hass, plant, entry, cardName);
        }
    }

    private announce(plant: string, entry: PlantInfoEntry, failed: boolean): void {
        // Every card may have let go of the plant while the request was out
        if (this.entries.get(plant) !== entry) {
            return;
        }
        entry.failed = failed;
        for (const listener of entry.listeners) {
            listener({ result: entry.result, failed });
        }
    }

    private entry(plant: string): PlantInfoEntry {
        let entry = this.entries.get(plant);
        if (entry === undefined) {
            entry = { result: undefined, failed: false, fetchedAt: 0, fetching: false, stale: false, listeners: new Set() };
            this.entries.set(plant, entry);
        }
        return entry;
    }
}

export const plantInfoCache = new PlantInfoCache();

/** Re-renders the host just after midnight in the given zone, so "today" moves. */
export class MidnightRefresh implements ReactiveController {
    private host: ReactiveControllerHost;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private timeZone: string | undefined;
    private connected = false;

    constructor(host: ReactiveControllerHost) {
        this.host = host;
        host.addController(this);
    }

    /** The zone is known once `hass` arrives, and the timer is re-armed if it changes. */
    setTimeZone(timeZone: string): void {
        if (timeZone === this.timeZone) {
            return;
        }
        this.timeZone = timeZone;
        this.arm();
    }

    hostConnected(): void {
        this.connected = true;
        this.arm();
    }

    hostDisconnected(): void {
        this.connected = false;
        this.disarm();
    }

    private arm(): void {
        this.disarm();
        if (!this.connected || this.timeZone === undefined) {
            return;
        }
        const clock: Clock = { now: new Date(), timeZone: this.timeZone };
        this.timer = setTimeout(() => {
            this.host.requestUpdate();
            this.arm();
        }, msUntilMidnight(clock));
    }

    private disarm(): void {
        clearTimeout(this.timer);
        this.timer = undefined;
    }
}

/** The "mark as done?" dialog, optionally with a "Done on" date. */
export class ConfirmDoneDialog {
    private host: ReactiveControllerHost;
    private text = '';
    private onConfirm: ((date: string | null) => void) | null = null;
    // Today, when the dialog offers a "Done on" field; it is the field's default and latest choice
    private today: string | null = null;
    private date = '';

    constructor(host: ReactiveControllerHost) {
        this.host = host;
    }

    /** `onConfirm` gets the picked date, or null when `today` is null and the dialog has no date field. */
    ask(text: string, onConfirm: (date: string | null) => void, today: string | null = null): void {
        this.text = text;
        this.onConfirm = onConfirm;
        this.today = today;
        this.date = today ?? '';
        this.host.requestUpdate();
    }

    setDate(date: string): void {
        this.date = date;
    }

    close(): void {
        // Called on every update while the plant is missing; only an open dialog needs a re-render
        if (this.onConfirm === null) {
            return;
        }
        this.onConfirm = null;
        this.host.requestUpdate();
    }

    confirm(): void {
        const onConfirm = this.onConfirm;
        if (onConfirm === null) {
            throw new Error('No action to confirm');
        }
        if (this.today === null) {
            onConfirm(null);
        } else if (isDoneDate(this.date, this.today)) {
            onConfirm(this.date);
        } else {
            // The field marks itself invalid; the dialog stays open for a better date
            return;
        }
        this.close();
    }

    private renderDateField(hass: HassLanguageContext): HTMLTemplateResult | typeof nothing {
        if (this.today === null) {
            return nothing;
        }
        // A native date field: HA's own date picker is not loaded on every dashboard
        return html`
            <label class="care-done-on">
                ${localize(hass, 'care_done_on')}
                <input type="date" required max="${this.today}" .value="${this.date}"
                    @input="${(event: Event) => this.setDate((event.target as HTMLInputElement).value)}">
            </label>`;
    }

    render(hass: HassLanguageContext): HTMLTemplateResult {
        if (this.onConfirm === null) {
            return html``;
        }
        const heading = localize(hass, 'care_confirm_done');
        return html`
            <ha-dialog
                open
                type="alert"
                width="small"
                header-title="${heading}"
                @closed="${() => this.close()}"
            >
                <div>${this.text}</div>
                ${this.renderDateField(hass)}
                <div slot="footer" class="care-confirm-actions">
                    <ha-button appearance="plain" @click="${() => this.close()}">
                        ${localize(hass, 'care_cancel')}
                    </ha-button>
                    <ha-button appearance="accent" @click="${() => this.confirm()}">
                        ${localize(hass, 'care_confirm_done')}
                    </ha-button>
                </div>
            </ha-dialog>
        `;
    }
}

export function careRowIcon(row: CareRow): string {
    if (isTaskKey(row.key)) {
        return TASK_ICON;
    }
    return careRowIcons[row.key];
}

/** "Water" for a built-in row, the to-do item's own summary for a custom task. */
export function careRowTitle(hass: HassLanguageContext, row: CareRow): string {
    if (row.task !== undefined) {
        return row.task.summary;
    }
    return localize(hass, `care_row_${row.key}`);
}

export function careStatusText(hass: CareHass, row: CareRow, clock: Clock): string {
    const label = statusLabel(row.status, clock);
    if (label === null) {
        return '';
    }
    const values: Record<string, string | number> = {};
    if (label.n !== undefined) {
        values.n = label.n;
    }
    if (label.date !== undefined) {
        values.date = formatCareDate(label.date, getHassLanguage(hass), clock.timeZone);
    }
    return localizeWith(hass, label.key, values);
}

/** Whether Done can be given an earlier date: plant records that for its own care types only. */
function backdatable(hass: CareHass, row: CareRow): boolean {
    return isCareType(row.key) && hass.services.plant?.mark_cared !== undefined;
}

/** Completes the row's open items, asking first when the task is not due yet. */
export function pressCareDone(hass: CareHass, dialog: ConfirmDoneDialog, list: string, plant: string, row: CareRow, cardName: string): void {
    const confirmation = doneConfirmation(row);
    if (confirmation === null) {
        completeCareRow(hass, list, row, cardName);
        return;
    }
    const clock = careClock(hass);
    const values: Record<string, string> = {};
    if (confirmation.date !== null) {
        values.date = formatCareDate(confirmation.date, getHassLanguage(hass), clock.timeZone);
    }
    const today = backdatable(hass, row) ? todayDate(clock) : null;
    dialog.ask(
        localizeWith(hass, confirmation.key, values),
        (date) => {
            if (date === null || date === today) {
                completeCareRow(hass, list, row, cardName);
            } else {
                markCaredOn(hass, plant, row, date, cardName);
            }
        },
        today,
    );
}

/** Records the row's care on an earlier day; plant completes the open items and plans the next one from that day. */
export function markCaredOn(hass: CareHass, plant: string, row: CareRow, date: string, cardName: string): void {
    if (!isCareType(row.key)) {
        throw new Error(`Plant does not record the ${row.key} row`);
    }
    hass.callService('plant', 'mark_cared', { care: row.key, date }, { entity_id: plant })
        .catch((err: unknown) => console.warn(`${cardName}: Failed to mark ${row.key} as done on ${date}:`, err));
}

export function completeCareRow(hass: CareHass, list: string, row: CareRow, cardName: string): void {
    if (row.done === null) {
        throw new Error(`Cannot complete the ${row.key} row`);
    }
    for (const uid of row.done.uids) {
        hass.callService('todo', 'update_item', { item: uid, status: 'completed' }, { entity_id: list })
            .catch((err: unknown) => console.warn(`${cardName}: Failed to mark ${row.key} as done:`, err));
    }
}

/** Moves every open item of the row to the due date `dueOf` gives it. */
function moveCareRow(hass: CareHass, list: string, row: CareRow, dueOf: (item: OpenItem, clock: Clock) => DueUpdate, cardName: string): void {
    const snooze = row.snooze;
    if (snooze === null) {
        throw new Error(`Cannot snooze the ${row.key} row`);
    }
    const clock = careClock(hass);
    for (const item of snooze.items) {
        const due = dueOf(item, clock);
        hass.callService('todo', 'update_item', { item: item.uid, ...due }, { entity_id: list })
            .catch((err: unknown) => console.warn(`${cardName}: Failed to snooze ${row.key}:`, err));
    }
}

export function snoozeCareRow(hass: CareHass, list: string, row: CareRow, days: number, cardName: string): void {
    moveCareRow(hass, list, row, (item, clock) => snoozedDueUpdate(item.due, days, clock), cardName);
}

/** Moves the row's open items to the date (YYYY-MM-DD), keeping the time of a timed item. */
export function snoozeCareRowUntil(hass: CareHass, list: string, row: CareRow, date: string, cardName: string): void {
    moveCareRow(hass, list, row, (item, clock) => dueUpdateOn(item.due, date, clock), cardName);
}

/** Moves the row's open items one interval on from their own due dates. */
export function skipCareRow(hass: CareHass, list: string, row: CareRow, cardName: string): void {
    const interval = skipInterval(row);
    if (interval === null) {
        throw new Error(`Cannot skip the ${row.key} row`);
    }
    moveCareRow(hass, list, row, (item, clock) => skippedDueUpdate(item.due, interval, clock), cardName);
}

/** Care state for one plant: the care block, its to-do items, Done, snooze and the early-Done dialog. */
export class CareTasksController implements ReactiveController {
    hass: CareHass | undefined;
    // undefined until plant/get_info has answered; null when plant sends no care block
    care: CareInfo | null | undefined = undefined;
    // The latest plant/get_info failed; `care` keeps the last good answer
    careError = false;
    readings: Readings = {};
    // The whole plant/get_info result, for a card that also draws the readings
    plantInfo: Record<string, unknown> | undefined = undefined;

    private host: CareHost;
    private cardName: string;
    private plantInfoMaxAgeMs: number;
    private plant: string | undefined;
    private todo: TodoSubscriptions;
    private dialog: ConfirmDoneDialog;
    private midnight: MidnightRefresh;
    private onPlantInfo: PlantInfoListener = (update) => this.takePlantInfo(update);

    constructor(host: CareHost, cardName: string, plantInfoMaxAgeMs: number = PLANT_INFO_INTERVAL_MS) {
        this.host = host;
        this.cardName = cardName;
        this.plantInfoMaxAgeMs = plantInfoMaxAgeMs;
        this.todo = new TodoSubscriptions(cardName, () => host.requestUpdate());
        this.dialog = new ConfirmDoneDialog(host);
        this.midnight = new MidnightRefresh(host);
        host.addController(this);
    }

    /** Called from the card's `hass` setter; the plant follows the card's config. */
    update(hass: CareHass, plant: string | undefined): void {
        this.hass = hass;
        this.midnight.setTimeZone(hass.config.time_zone);
        this.watchPlant(plant);
        if (plant !== undefined) {
            plantInfoCache.refresh(hass, plant, this.cardName, this.plantInfoMaxAgeMs);
        }
        this.syncTodoSubscription();
    }

    hostConnected(): void {
        if (this.plant !== undefined) {
            plantInfoCache.listen(this.plant, this.onPlantInfo);
            // The cache forgot the plant if this was its last card while disconnected
            if (this.hass !== undefined) {
                plantInfoCache.refresh(this.hass, this.plant, this.cardName, this.plantInfoMaxAgeMs);
            }
        }
        this.syncTodoSubscription();
    }

    hostDisconnected(): void {
        if (this.plant !== undefined) {
            plantInfoCache.unlisten(this.plant, this.onPlantInfo);
        }
        this.todo.close();
    }

    /** Stops everything, for a card that no longer shows care. */
    dispose(): void {
        this.hostDisconnected();
        this.midnight.hostDisconnected();
        this.host.removeController(this);
        this.host.removeController(this.midnight);
    }

    /** Takes a `plant/get_info` result. */
    setPlantInfo(result: Record<string, unknown>): void {
        this.plantInfo = result;
        this.care = (result.care as CareInfo | undefined) ?? null;
        this.readings = readingsFromPlantInfo(result);
        this.syncTodoSubscription();
        this.host.requestUpdate();
    }

    private takePlantInfo(update: PlantInfoUpdate): void {
        this.careError = update.failed;
        // A failed refresh still comes with the last good result, which a card joining now has not seen
        if (update.result !== undefined) {
            this.setPlantInfo(update.result);
            return;
        }
        if (!update.failed) {
            throw new Error(`${this.cardName}: plant info without a result`);
        }
        this.host.requestUpdate();
    }

    rows(stateObj: HomeAssistantEntity, clock: Clock): CareRow[] {
        const care = this.care ?? null;
        const dates = careDatesFromStates(care, this.requireHass().states);
        const list = care?.todo_list ?? null;
        const input = {
            plantEntityId: stateObj.entity_id,
            attributes: stateObj.attributes,
            care,
            items: list === null ? [] : this.todo.items(list),
            lastDone: dates.lastDone,
            nextWatering: dates.nextWatering,
            readings: this.readings,
        };
        return [...buildCareRows(input, clock), ...buildTaskRows(input, clock)];
    }

    statusText(row: CareRow, clock: Clock): string {
        return careStatusText(this.requireHass(), row, clock);
    }

    pressDone(row: CareRow): void {
        pressCareDone(this.requireHass(), this.dialog, this.list(row), this.requirePlant(), row, this.cardName);
    }

    snooze(row: CareRow, days: number): void {
        snoozeCareRow(this.requireHass(), this.list(row), row, days, this.cardName);
    }

    snoozeUntil(row: CareRow, date: string): void {
        snoozeCareRowUntil(this.requireHass(), this.list(row), row, date, this.cardName);
    }

    skip(row: CareRow): void {
        skipCareRow(this.requireHass(), this.list(row), row, this.cardName);
    }

    closeDialogs(): void {
        this.dialog.close();
    }

    renderConfirmDialog(): HTMLTemplateResult {
        return this.dialog.render(this.requireHass());
    }

    private requireHass(): CareHass {
        if (this.hass === undefined) {
            throw new Error(`${this.cardName}: hass is not set yet`);
        }
        return this.hass;
    }

    private requirePlant(): string {
        if (this.plant === undefined) {
            throw new Error(`${this.cardName}: no plant is set`);
        }
        return this.plant;
    }

    private list(row: CareRow): string {
        const list = this.care?.todo_list;
        if (!list) {
            throw new Error(`No to-do list for the ${row.key} row`);
        }
        return list;
    }

    private watchPlant(plant: string | undefined): void {
        if (plant === this.plant) {
            return;
        }
        if (this.plant !== undefined) {
            plantInfoCache.unlisten(this.plant, this.onPlantInfo);
        }
        this.plant = plant;
        this.care = undefined;
        this.careError = false;
        this.readings = {};
        this.plantInfo = undefined;
        // The old plant's list would otherwise stay subscribed until the new plant's info arrives
        this.todo.close();
        // An open early-Done question would complete the old plant's items
        this.dialog.close();
        if (plant !== undefined && this.host.isConnected) {
            plantInfoCache.listen(plant, this.onPlantInfo);
        }
    }

    private syncTodoSubscription(): void {
        if (!this.host.isConnected || this.care === undefined || this.hass === undefined) {
            return;
        }
        const list = this.care?.todo_list ?? null;
        this.todo.sync(this.hass, list === null ? new Set() : new Set([list]));
    }
}
