import { CSSResult, HTMLTemplateResult, LitElement, html, nothing } from 'lit';
import { state } from 'lit/decorators.js';
import { HomeAssistant } from 'custom-card-helpers';
import { careButtonStyle } from './care/styles';
import { agendaStyle } from './care/agenda-styles';
import {
    careClock,
    careRowIcon,
    careRowTitle,
    careStatusText,
    completeCareRow,
    ConfirmDoneDialog,
    MidnightRefresh,
    plantInfoCache,
    PlantInfoListener,
    pressCareDone,
    skipCareRow,
    snoozeCareRow,
    snoozeCareRowUntil,
    TodoSubscriptions,
} from './care/controller';
import {
    alertClasses,
    buildCareRows,
    buildTaskRows,
    careDatesFromStates,
    CARE_TYPES,
    CareInfo,
    CareRowInput,
    CareType,
    Clock,
    completedToday,
    isTaskKey,
    showCareValueOf,
} from './care/model';
import { onActivateKey, renderRowActions, renderSnoozeMenu } from './care/row-actions';
import {
    agendaCareTypes,
    agendaSummary,
    agendaTasks,
    applyFilter,
    AgendaGroup,
    AgendaTask,
    bulkWaterTasks,
    CompletedEntry,
    completedTodayEntries,
    DEFAULT_DAYS,
    filterChips,
    FilterKind,
    GroupBy,
    groupByArea,
    groupByDue,
    laterTasks,
    plantArea,
    plantsInScope,
    PlantCompleted,
    PlantRows,
    Registry,
    validateAgendaOptions,
} from './care/agenda';
import { FlowerCareAgendaConfig } from './types/flower-card-types';
import { AGENDA_CARD_DOCUMENTATION_URL, AGENDA_CARD_NAME, careRowIcons, TASK_ICON } from './utils/constants';
import { localize, localizeWith } from './localize/localize';
import { entityDisplayName, getConfigFormLanguage, moreInfo, resolveEntityPicture } from './utils/utils';

const CARD_LABEL = 'Flower care agenda';

export function validateAgendaConfig(config: Partial<FlowerCareAgendaConfig>): FlowerCareAgendaConfig {
    validateAgendaOptions(config);
    return config as FlowerCareAgendaConfig;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
(window as any).customCards = (window as any).customCards || [];
const alreadyListed = (window as any).customCards.some((card: { type: string }) => card.type === AGENDA_CARD_NAME);
if (!alreadyListed) {
    (window as any).customCards.push({
        type: AGENDA_CARD_NAME,
        name: localize({ language: getConfigFormLanguage() }, 'agenda_card_name'),
        preview: true,
        description: 'Care tasks of all plants in an area, sorted by due date, for https://github.com/Olen/homeassistant-plant',
        documentationURL: AGENDA_CARD_DOCUMENTATION_URL,
    });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export default class FlowerCareAgenda extends LitElement {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @state() _hass?: any;
    @state() config?: FlowerCareAgendaConfig;
    @state() private filterArea: string | null = null;
    @state() private filterCare: FilterKind | null = null;
    @state() private showLater = false;
    @state() private showCompleted = false;
    @state() private snoozeMenu: string | null = null;

    // undefined until plant/get_info has answered; null when plant sends no care block
    private careByPlant = new Map<string, CareInfo | null>();
    private plantInfoListeners = new Map<string, PlantInfoListener>();
    private pictureSource = new Map<string, string | undefined>();
    private pictureUrl = new Map<string, string | undefined>();
    private todo = new TodoSubscriptions(CARD_LABEL, () => this.requestUpdate());
    private dialog = new ConfirmDoneDialog(this);
    private midnight = new MidnightRefresh(this);
    private plants: string[] = [];

    set hass(hass: HomeAssistant) {
        this._hass = hass;
        this.midnight.setTimeZone(hass.config.time_zone);
        if (!this.config) {
            return;
        }
        this.plants = plantsInScope(Object.keys(hass.states), this.registry(), this.config);
        this.watchPlants();
        for (const plant of this.plants) {
            plantInfoCache.refresh(hass, plant, CARD_LABEL);
            this.trackPicture(plant);
        }
        this.syncTodo();
    }

    connectedCallback(): void {
        super.connectedCallback();
        this.watchPlants();
        // The cache forgot a plant if this was its last card while disconnected
        if (this._hass) {
            for (const plant of this.plants) {
                plantInfoCache.refresh(this._hass, plant, CARD_LABEL);
            }
        }
        this.syncTodo();
    }

    disconnectedCallback(): void {
        super.disconnectedCallback();
        for (const plant of [...this.plantInfoListeners.keys()]) {
            this.unwatchPlant(plant);
        }
        this.todo.close();
    }

    /** Listens for the plant info of the plants in scope, and only those. */
    private watchPlants(): void {
        if (!this.isConnected) {
            return;
        }
        for (const plant of [...this.plantInfoListeners.keys()]) {
            if (!this.plants.includes(plant)) {
                this.unwatchPlant(plant);
            }
        }
        for (const plant of this.plants) {
            if (!this.plantInfoListeners.has(plant)) {
                this.watchPlant(plant);
            }
        }
    }

    private watchPlant(plant: string): void {
        const listener: PlantInfoListener = (update) => {
            // A failed fetch keeps the plant's last care block; a plant never answered stays out of the agenda
            if (update.result === undefined) {
                return;
            }
            this.careByPlant.set(plant, (update.result.care as CareInfo | undefined) ?? null);
            this.syncTodo();
            this.requestUpdate();
        };
        this.plantInfoListeners.set(plant, listener);
        plantInfoCache.listen(plant, listener);
    }

    private unwatchPlant(plant: string): void {
        const listener = this.plantInfoListeners.get(plant);
        if (listener === undefined) {
            return;
        }
        this.plantInfoListeners.delete(plant);
        this.careByPlant.delete(plant);
        plantInfoCache.unlisten(plant, listener);
    }

    private registry(): Registry {
        return {
            entities: this._hass.entities ?? {},
            devices: this._hass.devices ?? {},
            areas: this._hass.areas ?? {},
        };
    }

    private syncTodo(): void {
        if (!this.isConnected || !this._hass) {
            return;
        }
        const lists = new Set<string>();
        for (const plant of this.plants) {
            const list = this.careByPlant.get(plant)?.todo_list;
            if (list) {
                lists.add(list);
            }
        }
        this.todo.sync(this._hass, lists);
    }

    private trackPicture(plant: string): void {
        const source = this._hass.states[plant]?.attributes.entity_picture;
        if (this.pictureSource.has(plant) && this.pictureSource.get(plant) === source) {
            return;
        }
        this.pictureSource.set(plant, source);
        resolveEntityPicture(this._hass, source, (url) => {
            this.pictureUrl.set(plant, url);
            this.requestUpdate();
        });
    }

    static getConfigForm() {
        const language = getConfigFormLanguage();
        const careOptions = CARE_TYPES.map((careType) => ({
            value: showCareValueOf(careType),
            label: localize({ language }, `care_row_${careType}`),
        }));
        return {
            schema: [
                { name: 'title', selector: { text: {} } },
                {
                    type: 'expandable',
                    name: '',
                    title: localize({ language }, 'settings_scope'),
                    schema: [
                        { name: 'area', selector: { area: {} } },
                        { name: 'floor', selector: { floor: {} } },
                        { name: 'label', selector: { label: {} } },
                        { name: 'exclude_label', selector: { label: {} } },
                    ],
                },
                {
                    type: 'expandable',
                    name: '',
                    title: localize({ language }, 'settings_appearance'),
                    schema: [
                        {
                            name: 'group_by',
                            selector: {
                                select: {
                                    options: [
                                        { value: 'due', label: localize({ language }, 'settings_group_by_due') },
                                        { value: 'area', label: localize({ language }, 'settings_group_by_area') },
                                    ],
                                },
                            },
                        },
                        { name: 'days', selector: { number: { min: 1, max: 60, mode: 'box' } } },
                        { name: 'show_care', selector: { select: { multiple: true, options: careOptions } } },
                        { name: 'show_predictions', default: true, selector: { boolean: {} } },
                        { name: 'show_tasks', default: true, selector: { boolean: {} } },
                        { name: 'show_filters', selector: { boolean: {} } },
                    ],
                },
            ],
            assertConfig: validateAgendaConfig,
            // Fields left out (title) get HA's own label in the user's language
            computeLabel: (schema: { name: string }): string | undefined => {
                const labels: Record<string, string> = {
                    area: localize({ language }, 'settings_area'),
                    floor: localize({ language }, 'settings_floor'),
                    label: localize({ language }, 'settings_label'),
                    exclude_label: localize({ language }, 'settings_exclude_label'),
                    group_by: localize({ language }, 'settings_group_by'),
                    days: localize({ language }, 'settings_days'),
                    show_care: localize({ language }, 'settings_show_care_info'),
                    show_predictions: localize({ language }, 'settings_show_predictions'),
                    show_tasks: localize({ language }, 'settings_show_tasks'),
                    show_filters: localize({ language }, 'settings_show_filters'),
                };
                return labels[schema.name];
            },
        };
    }

    static getStubConfig() {
        return { group_by: 'due', days: DEFAULT_DAYS };
    }

    setConfig(config: FlowerCareAgendaConfig): void {
        this.config = validateAgendaConfig(config);
    }

    getCardSize(): number {
        return 6;
    }

    getGridOptions() {
        return { columns: 12, min_columns: 6, rows: 'auto' };
    }

    private horizon(): number {
        return this.config?.days ?? DEFAULT_DAYS;
    }

    private groupBy(): GroupBy {
        return this.config?.group_by ?? 'due';
    }

    private areaName(areaId: string | null): string {
        if (areaId === null || areaId === '') {
            return localize(this._hass, 'agenda_no_area');
        }
        return this._hass.areas?.[areaId]?.name ?? areaId;
    }

    private cardTitle(): string {
        if (this.config?.title) {
            return this.config.title;
        }
        if (this.config?.area) {
            return this.areaName(this.config.area);
        }
        if (this.config?.floor) {
            return this._hass.floors?.[this.config.floor]?.name ?? this.config.floor;
        }
        return localize(this._hass, 'agenda_title_default');
    }

    /** What the care model needs for one plant; null until the plant's info has answered. */
    private careInput(plant: string): CareRowInput | null {
        const stateObj = this._hass.states[plant];
        if (!stateObj || !this.careByPlant.has(plant)) {
            return null;
        }
        const care = this.careByPlant.get(plant) ?? null;
        const list = care?.todo_list ?? null;
        const dates = careDatesFromStates(care, this._hass.states);
        return {
            plantEntityId: plant,
            attributes: stateObj.attributes,
            care,
            items: list === null ? [] : this.todo.items(list),
            lastDone: dates.lastDone,
            nextWatering: dates.nextWatering,
            readings: {},
        };
    }

    private plantRows(clock: Clock): PlantRows[] {
        const registry = this.registry();
        const result: PlantRows[] = [];
        for (const plant of this.plants) {
            const input = this.careInput(plant);
            if (input === null) {
                continue;
            }
            const rows = [...buildCareRows(input, clock), ...buildTaskRows(input, clock)];
            result.push({ plant, name: this.plantName(plant), area: plantArea(plant, registry), rows });
        }
        return result;
    }

    private plantsCompletedToday(clock: Clock): PlantCompleted[] {
        const result: PlantCompleted[] = [];
        for (const plant of this.plants) {
            const input = this.careInput(plant);
            if (input === null) {
                continue;
            }
            result.push({ plant, name: this.plantName(plant), completed: completedToday(input, clock) });
        }
        return result;
    }

    private plantName(plant: string): string {
        return entityDisplayName(this._hass, this._hass.states[plant]);
    }

    private listOf(task: AgendaTask): string {
        const list = this.careByPlant.get(task.plant)?.todo_list;
        if (!list) {
            throw new Error(`No to-do list for ${task.plant}`);
        }
        return list;
    }

    private isSensorTask(task: AgendaTask): boolean {
        const care = this.careByPlant.get(task.plant);
        return care?.modes[task.row.key as CareType] === 'sensor' && task.row.status.kind !== 'prediction';
    }

    private waterAll(tasks: AgendaTask[]): void {
        for (const task of tasks) {
            completeCareRow(this._hass, this.listOf(task), task.row, CARD_LABEL);
        }
    }

    private snooze(task: AgendaTask, days: number): void {
        snoozeCareRow(this._hass, this.listOf(task), task.row, days, CARD_LABEL);
        this.snoozeMenu = null;
    }

    private snoozeUntil(task: AgendaTask, date: string): void {
        snoozeCareRowUntil(this._hass, this.listOf(task), task.row, date, CARD_LABEL);
        this.snoozeMenu = null;
    }

    private skip(task: AgendaTask): void {
        skipCareRow(this._hass, this.listOf(task), task.row, CARD_LABEL);
        this.snoozeMenu = null;
    }

    private toggleFilterArea(area: string): void {
        this.filterArea = this.filterArea === area ? null : area;
    }

    private toggleFilterCare(kind: FilterKind): void {
        this.filterCare = this.filterCare === kind ? null : kind;
    }

    private renderThumb(task: AgendaTask): HTMLTemplateResult {
        const url = this.pictureUrl.get(task.plant);
        const open = () => moreInfo(this, task.plant);
        // The row text is the keyboard target for the same action
        if (url) {
            return html`<img class="agenda-thumb" src="${url}" alt="" aria-hidden="true" @click="${open}">`;
        }
        return html`<div class="agenda-thumb placeholder" aria-hidden="true" @click="${open}"><ha-icon .icon="${'mdi:flower'}"></ha-icon></div>`;
    }

    private renderWhen(task: AgendaTask, clock: Clock): HTMLTemplateResult {
        const showArea = !this.config?.area && this.groupBy() !== 'area';
        const prediction = task.row.status.kind === 'prediction';
        return html`
            <div class="agenda-when">
                <span class="${prediction ? 'predicted' : ''}">${careStatusText(this._hass, task.row, clock)}</span>
                ${this.isSensorTask(task) ? html`<span class="agenda-tag">${localize(this._hass, 'agenda_sensor')}</span>` : nothing}
                ${showArea ? html`<span>· ${this.areaName(task.area)}</span>` : nothing}
            </div>`;
    }

    private renderTask(task: AgendaTask, clock: Clock): HTMLTemplateResult {
        const key = `${task.plant}:${task.row.key}`;
        const actions = renderRowActions(this._hass, task.row, {
            toggleSnoozeMenu: () => { this.snoozeMenu = this.snoozeMenu === key ? null : key; },
            pressDone: () => pressCareDone(this._hass, this.dialog, this.listOf(task), task.plant, task.row, CARD_LABEL),
        });
        return html`
            <div class="agenda-item">
                <div class="agenda-row ${alertClasses(task.row)}">
                    ${this.renderThumb(task)}
                    <div class="agenda-text" role="button" tabindex="0"
                        @click="${() => moreInfo(this, task.plant)}" @keydown="${onActivateKey(() => moreInfo(this, task.plant))}">
                        <div class="agenda-what">
                            <ha-icon .icon="${careRowIcon(task.row)}"></ha-icon>
                            <span class="agenda-plant">${task.names.join(', ')}</span>
                            <span>· ${careRowTitle(this._hass, task.row)}</span>
                        </div>
                        ${this.renderWhen(task, clock)}
                    </div>
                    ${actions}
                </div>
                ${renderSnoozeMenu(this._hass, task.row, this.snoozeMenu === key, clock, {
                    snooze: (days) => this.snooze(task, days),
                    snoozeUntil: (date) => this.snoozeUntil(task, date),
                    skip: () => this.skip(task),
                })}
            </div>`;
    }

    private renderBulk(group: AgendaGroup): HTMLTemplateResult | typeof nothing {
        const bulk = bulkWaterTasks(group.tasks);
        const eligible = this.groupBy() === 'area' || group.key === 'today' || group.key === 'overdue';
        if (!eligible || bulk.length < 2) {
            return nothing;
        }
        return html`
            <ha-button size="s" appearance="outlined" @click="${() => this.waterAll(bulk)}">
                ${localizeWith(this._hass, 'agenda_water_all', { n: bulk.length })}
            </ha-button>`;
    }

    private groupLabel(group: AgendaGroup): string {
        if (this.groupBy() === 'area') {
            return this.areaName(group.key);
        }
        return localize(this._hass, `agenda_group_${group.key}`);
    }

    private renderGroup(group: AgendaGroup, clock: Clock): HTMLTemplateResult {
        return html`
            <div class="agenda-group">
                <div class="agenda-group-head ${group.key === 'overdue' ? 'overdue' : ''}">
                    <span>${this.groupLabel(group)}</span>
                    <span class="agenda-count">${group.tasks.length}</span>
                    <span class="agenda-spacer"></span>
                    ${this.renderBulk(group)}
                </div>
                <div class="agenda-rows">${group.tasks.map((task) => this.renderTask(task, clock))}</div>
            </div>`;
    }

    private renderFilters(tasks: AgendaTask[]): HTMLTemplateResult | typeof nothing {
        if (!this.config?.show_filters) {
            return nothing;
        }
        const { areas, kinds } = filterChips(tasks);
        areas.sort((a, b) => this.areaName(a).localeCompare(this.areaName(b)));
        return html`
            <div class="agenda-chips">
                ${areas.map((area) => html`
                    <button class="agenda-chip" aria-pressed="${this.filterArea === area}" @click="${() => this.toggleFilterArea(area)}">
                        ${this.areaName(area)}
                    </button>`)}
                ${kinds.map((kind) => html`
                    <button class="agenda-chip" aria-pressed="${this.filterCare === kind}" @click="${() => this.toggleFilterCare(kind)}">
                        <ha-icon .icon="${kind === 'task' ? TASK_ICON : careRowIcons[kind]}"></ha-icon>${localize(this._hass, kind === 'task' ? 'agenda_tasks' : `care_row_${kind}`)}
                    </button>`)}
            </div>`;
    }

    private filtered(tasks: AgendaTask[]): AgendaTask[] {
        const filter = { area: this.filterArea, care: this.filterCare };
        return applyFilter(tasks, filter, this.config?.show_filters ?? false);
    }

    private renderSummary(tasks: AgendaTask[]): HTMLTemplateResult {
        const summary = agendaSummary(tasks, this.horizon());
        return html`
            <span class="agenda-summary">
                ${localizeWith(this._hass, 'agenda_summary', { n: summary.todo })}
                ${summary.overdue > 0 ? html` · <b>${localizeWith(this._hass, 'agenda_summary_overdue', { n: summary.overdue })}</b>` : nothing}
            </span>`;
    }

    private completedTitle(entry: CompletedEntry): string {
        if (entry.summary !== null) {
            return entry.summary;
        }
        return localize(this._hass, `care_row_${entry.key}`);
    }

    private renderCompleted(entries: CompletedEntry[]): HTMLTemplateResult | typeof nothing {
        if (entries.length === 0) {
            return nothing;
        }
        return html`
            <div class="agenda-completed">
                <div>
                    <ha-icon .icon="${'mdi:check'}"></ha-icon>
                    ${localizeWith(this._hass, 'agenda_completed_today', { n: entries.length })} ·
                    <ha-button size="s" appearance="plain" @click="${() => { this.showCompleted = !this.showCompleted; }}">
                        ${localize(this._hass, this.showCompleted ? 'agenda_hide' : 'agenda_show')}
                    </ha-button>
                </div>
                ${this.showCompleted ? entries.map((entry) => html`
                    <div class="agenda-completed-item">
                        <ha-icon .icon="${isTaskKey(entry.key) ? TASK_ICON : careRowIcons[entry.key]}"></ha-icon>
                        <span>${entry.names.join(', ')} · ${this.completedTitle(entry)}</span>
                    </div>`) : nothing}
            </div>`;
    }

    render(): HTMLTemplateResult {
        if (!this.config || !this._hass) return html``;
        const clock = careClock(this._hass);
        const all = agendaTasks(
            this.plantRows(clock),
            agendaCareTypes(this.config.show_care),
            this.config.show_predictions ?? true,
            this.config.show_tasks ?? true,
            clock,
        );
        const tasks = this.filtered(all);
        const horizon = this.showLater ? Number.MAX_SAFE_INTEGER : this.horizon();
        const grouped = this.groupBy() === 'area'
            ? groupByArea(tasks, horizon, (areaId) => this.areaName(areaId))
            : groupByDue(tasks, horizon);
        const later = laterTasks(tasks, this.horizon());
        const completed = completedTodayEntries(
            this.plantsCompletedToday(clock),
            agendaCareTypes(this.config.show_care),
            this.config.show_tasks ?? true,
        );

        return html`
            <ha-card>
                <h1 class="card-header">
                    <span class="name">${this.cardTitle()}</span>
                    ${this.renderSummary(tasks)}
                </h1>
                ${this.renderFilters(all)}
                <div class="agenda-body">
                    ${grouped.groups.map((group) => this.renderGroup(group, clock))}
                </div>
                ${grouped.groups.length === 0 ? html`
                    <div class="agenda-empty">
                        <ha-icon .icon="${'mdi:leaf'}"></ha-icon>
                        <div>${localizeWith(this._hass, 'agenda_empty', { n: this.horizon() })}</div>
                    </div>` : nothing}
                ${later.length > 0 ? html`
                    <div class="agenda-later">
                        ${localizeWith(this._hass, 'agenda_later', { n: later.length })} ·
                        <ha-button size="s" appearance="plain" @click="${() => { this.showLater = !this.showLater; }}">
                            ${localize(this._hass, this.showLater ? 'agenda_hide' : 'agenda_show')}
                        </ha-button>
                    </div>` : nothing}
                ${this.renderCompleted(completed)}
            </ha-card>
            ${this.dialog.render(this._hass)}
        `;
    }

    static get styles(): CSSResult[] {
        return [careButtonStyle, agendaStyle];
    }
}

// Plant serves its own copy, so another copy may already have defined the card
if (!customElements.get(AGENDA_CARD_NAME)) {
    customElements.define(AGENDA_CARD_NAME, FlowerCareAgenda);
}
