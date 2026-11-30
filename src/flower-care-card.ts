import { CSSResult, HTMLTemplateResult, LitElement, html, nothing } from 'lit';
import { state } from 'lit/decorators.js';
import { HomeAssistant } from 'custom-card-helpers';
import { style } from './styles';
import { careButtonStyle, careStyle } from './care/styles';
import { careClock, careRowIcon, careRowTitle, CareTasksController } from './care/controller';
import { onActivateKey, renderRowActions, renderSnoozeMenu } from './care/row-actions';
import {
    CareInfo,
    alertClasses,
    CareRow,
    careHeaderDisplayType,
    Clock,
    formatCareDate,
    initiallyExpanded,
    AnyRowKey,
    isCareType,
    isTaskKey,
    nothingDue,
    rowKeysFromShowCare,
} from './care/model';
import { CARE_DISPLAY_TYPES, EntitySuggestion, ExtraBadge, FlowerCareCardConfig, HomeAssistantEntity } from './types/flower-card-types';
import { computeCareDialogState, renderBattery, renderCareDialog, renderExtraBadges } from './utils/attributes';
import { CARE_CARD_DOCUMENTATION_URL, CARE_CARD_NAME, getCareAreaFields } from './utils/constants';
import { getHassLanguage, localize, localizeWith } from './localize/localize';
import { renderImageDialog, renderPlantHeader } from './utils/header';
import { batteryLevelFields, entityDisplayName, getConfigFormLanguage, getHaVersion, moreInfo, nameSelector, resolveEntityPicture, shouldEnableImageLightbox } from './utils/utils';

/** Checks the options; a config without an entity still passes, so the editor can pick one. */
export function assertCareCardOptions(config: Partial<FlowerCareCardConfig>): void {
    rowKeysFromShowCare(config.show_care);
    if (config.display_type !== undefined && !CARE_DISPLAY_TYPES.includes(config.display_type)) {
        throw new Error(`Unknown display_type "${config.display_type}"; use one of: ${CARE_DISPLAY_TYPES.join(', ')}`);
    }
}

export function validateCareCardConfig(config: Partial<FlowerCareCardConfig>): FlowerCareCardConfig {
    if (!config.entity) {
        throw new Error("You need to define an entity");
    }
    assertCareCardOptions(config);
    return config as FlowerCareCardConfig;
}

export const getCareCardEntitySuggestion = (hass: HomeAssistant, entityId: string): EntitySuggestion<FlowerCareCardConfig>[] | null => {
    if (entityId.split('.')[0] !== 'plant') {
        return null;
    }
    return [
        { label: localize(hass, 'settings_full'), config: { type: `custom:${CARE_CARD_NAME}`, entity: entityId, display_type: 'full' } },
        { label: localize(hass, 'settings_folded'), config: { type: `custom:${CARE_CARD_NAME}`, entity: entityId, display_type: 'folded' } },
        { label: localize(hass, 'settings_compact'), config: { type: `custom:${CARE_CARD_NAME}`, entity: entityId, display_type: 'compact' } },
    ];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
(window as any).customCards = (window as any).customCards || [];
const alreadyListed = (window as any).customCards.some((card: { type: string }) => card.type === CARE_CARD_NAME);
if (!alreadyListed) {
    (window as any).customCards.push({
        type: CARE_CARD_NAME,
        name: localize({ language: getConfigFormLanguage() }, 'care_card_name'),
        preview: true,
        description: 'Care tasks for a plant from https://github.com/Olen/homeassistant-plant',
        documentationURL: CARE_CARD_DOCUMENTATION_URL,
        getEntitySuggestion: getCareCardEntitySuggestion,
    });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export default class FlowerCareCard extends LitElement {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @state() _hass?: any;
    @state() config?: FlowerCareCardConfig;
    // Rows start unfolded or folded by display type; a tap flips one row
    @state() private unfoldByDefault = true;
    @state() private flipped: Set<AnyRowKey> = new Set();
    @state() private _snoozeMenuRow: AnyRowKey | null = null;
    @state() private _careDialogOpen = false;
    @state() private _imageDialogOpen = false;
    @state() private _careDialogFields: string[] = [];
    @state() private _careDialogTitle = '';

    private stateObj: HomeAssistantEntity | undefined;
    private _lastEntityPicture: string | undefined;
    private _resolvedImageUrl: string | undefined;
    private careTasks = new CareTasksController(this, 'Flower care card');

    set hass(hass: HomeAssistant) {
        this._hass = hass;
        this.careTasks.update(hass, this.config?.entity);
        this.stateObj = this.config?.entity ? hass.states[this.config.entity] as HomeAssistantEntity : undefined;

        const entityPicture = this.stateObj?.attributes.entity_picture;
        if (entityPicture !== this._lastEntityPicture) {
            this._lastEntityPicture = entityPicture;
            this._resolveEntityPicture(hass, entityPicture);
        }
    }

    private _resolveEntityPicture(hass: HomeAssistant, entityPicture: string | undefined): void {
        resolveEntityPicture(hass, entityPicture, (url) => {
            this._resolvedImageUrl = url;
            this.requestUpdate();
        });
    }

    static getConfigForm() {
        const language = getConfigFormLanguage();
        return {
            schema: [
                {
                    name: "entity",
                    required: true,
                    selector: { entity: { domain: "plant" } }
                },
                nameSelector(getHaVersion()),
                {
                    name: "battery_sensor",
                    selector: { entity: { domain: "sensor", device_class: "battery" } }
                },
                ...batteryLevelFields(),
                {
                    type: "expandable",
                    name: "",
                    title: localize({ language }, 'settings_care_info'),
                    schema: [
                        {
                            name: "show_care",
                            selector: {
                                select: {
                                    multiple: true,
                                    options: getCareAreaFields(language)
                                }
                            }
                        },
                        {
                            name: "show_tasks",
                            default: true,
                            selector: { boolean: {} }
                        }
                    ]
                },
                {
                    type: "expandable",
                    name: "",
                    title: localize({ language }, 'settings_appearance'),
                    schema: [
                        {
                            name: "display_type",
                            selector: {
                                select: {
                                    options: [
                                        { value: "full", label: localize({ language }, 'settings_full') },
                                        { value: "folded", label: localize({ language }, 'settings_folded') },
                                        { value: "compact", label: localize({ language }, 'settings_compact') }
                                    ]
                                }
                            }
                        },
                        {
                            name: "hide_species",
                            selector: { boolean: {} }
                        },
                        {
                            name: "hide_image",
                            selector: { boolean: {} }
                        }
                    ]
                }
            ],
            assertConfig: assertCareCardOptions,
            // Fields left out (entity, name) get HA's own label in the user's language
            computeLabel: (schema: { name: string }): string | undefined => {
                const labels: Record<string, string> = {
                    display_type: localize({ language }, 'settings_display_type'),
                    battery_sensor: localize({ language }, 'settings_battery_sensor'),
                    battery_warn_level: localize({ language }, 'settings_battery_warn_level'),
                    battery_ok_level: localize({ language }, 'settings_battery_ok_level'),
                    show_care: localize({ language }, 'settings_show_care_info'),
                    show_tasks: localize({ language }, 'settings_show_tasks'),
                    hide_species: localize({ language }, 'settings_hide_species'),
                    hide_image: localize({ language }, 'settings_hide_image'),
                };
                return labels[schema.name];
            }
        };
    }

    static getStubConfig(ha: HomeAssistant) {
        const plantId = Object.keys(ha.states).find((entityId) => entityId.startsWith('plant.'));
        return {
            entity: plantId ?? 'plant.my_plant',
            display_type: 'full',
        };
    }

    setConfig(config: FlowerCareCardConfig): void {
        this.config = validateCareCardConfig(config);
        this.unfoldByDefault = initiallyExpanded(this.config.display_type);
        this.flipped = new Set();
    }

    getCardSize(): number {
        return 6;
    }

    getGridOptions() {
        // A full section column: narrower, and status + snooze + Done wrap
        return { columns: 12, min_columns: 6, rows: 'auto' };
    }

    private isUnfolded(key: AnyRowKey): boolean {
        return this.unfoldByDefault !== this.flipped.has(key);
    }

    private toggleRow(key: AnyRowKey): void {
        const flipped = new Set(this.flipped);
        if (flipped.has(key)) {
            flipped.delete(key);
        } else {
            flipped.add(key);
        }
        this.flipped = flipped;
    }

    private toggleSnoozeMenu(key: AnyRowKey): void {
        this._snoozeMenuRow = this._snoozeMenuRow === key ? null : key;
    }

    private snooze(row: CareRow, days: number): void {
        this.careTasks.snooze(row, days);
        this._snoozeMenuRow = null;
    }

    private snoozeUntil(row: CareRow, date: string): void {
        this.careTasks.snoozeUntil(row, date);
        this._snoozeMenuRow = null;
    }

    private skip(row: CareRow): void {
        this.careTasks.skip(row);
        this._snoozeMenuRow = null;
    }

    openCareDialog(badge: ExtraBadge): void {
        const { open, fields, title } = computeCareDialogState(badge, getHassLanguage(this._hass));
        this._careDialogFields = fields;
        this._careDialogTitle = title;
        this._careDialogOpen = open;
    }

    private _closeCareDialog(): void {
        this._careDialogOpen = false;
    }

    private renderCareDialog(): HTMLTemplateResult {
        const attributes = this.stateObj?.attributes;
        return renderCareDialog(this._hass, attributes, this._careDialogFields, this._careDialogTitle, () => this._closeCareDialog());
    }

    openImageDialog(): void {
        this._imageDialogOpen = true;
    }

    private _closeImageDialog(): void {
        this._imageDialogOpen = false;
    }

    private renderImageDialog(): HTMLTemplateResult {
        const displayName = this.stateObj ? entityDisplayName(this._hass, this.stateObj, this.config?.name) : '';
        return renderImageDialog(this._resolvedImageUrl, displayName, () => this._closeImageDialog());
    }

    private renderSubLine(row: CareRow): HTMLTemplateResult | typeof nothing {
        if (!isCareType(row.key)) {
            return nothing;
        }
        const parts: string[] = this.readingParts(row);
        if (row.lastDone === null) {
            parts.push(localize(this._hass, 'care_not_recorded'));
        } else {
            parts.push(localizeWith(this._hass, 'care_last', { date: formatCareDate(row.lastDone, getHassLanguage(this._hass), careClock(this._hass).timeZone) }));
        }
        if (row.intervalDays !== null) {
            parts.push(localizeWith(this._hass, 'care_every', { n: row.intervalDays }));
        }
        return html`<div class="care-row-sub">${parts.join(' · ')}</div>`;
    }

    private readingParts(row: CareRow): string[] {
        const reading = row.reading;
        if (reading === null) {
            return [];
        }
        const key = row.key === 'water' ? 'care_reading_moisture' : 'care_reading_conductivity';
        return [
            localizeWith(this._hass, key, { value: reading.value, unit: reading.unit }),
            localizeWith(this._hass, 'care_reading_min', { min: `${reading.min} ${reading.unit}` }),
        ];
    }

    private renderMoistureBar(row: CareRow): HTMLTemplateResult | typeof nothing {
        if (row.key !== 'water' || row.reading === null || row.reading.barFraction === null) {
            return nothing;
        }
        return html`<div class="care-progress"><div class="moisture" style="width: ${row.reading.barFraction * 100}%"></div></div>`;
    }

    private renderProgress(row: CareRow): HTMLTemplateResult | typeof nothing {
        if (row.progress === null) {
            return nothing;
        }
        const overdue = row.status.kind === 'overdue' ? 'overdue' : '';
        return html`<div class="care-progress"><div class="${overdue}" style="width: ${row.progress * 100}%"></div></div>`;
    }

    private renderRow(row: CareRow, clock: Clock): HTMLTemplateResult {
        const expanded = this.isUnfolded(row.key);
        const actions = renderRowActions(this._hass, row, {
            toggleSnoozeMenu: () => this.toggleSnoozeMenu(row.key),
            pressDone: () => this.careTasks.pressDone(row),
        });
        return html`
            <div class="care-row care-row-${row.key} ${alertClasses(row)} ${expanded ? '' : 'folded'}">
                <div class="care-row-head">
                    <div class="care-row-toggle" role="button" tabindex="0" aria-expanded="${expanded}"
                        @click="${() => this.toggleRow(row.key)}" @keydown="${onActivateKey(() => this.toggleRow(row.key))}">
                        <ha-icon .icon="${careRowIcon(row)}"></ha-icon>
                        <span class="care-row-title">${careRowTitle(this._hass, row)}</span>
                        <span class="care-row-status">${this.careTasks.statusText(row, clock)}</span>
                    </div>
                    ${actions}
                </div>
                ${renderSnoozeMenu(this._hass, row, this._snoozeMenuRow === row.key, clock, {
                    snooze: (days) => this.snooze(row, days),
                    snoozeUntil: (date) => this.snoozeUntil(row, date),
                    skip: () => this.skip(row),
                })}
                ${expanded ? html`
                    ${this.renderMoistureBar(row)}
                    ${this.renderProgress(row)}
                    ${this.renderSubLine(row)}
                    ${row.texts.map((text) => html`<div class="care-text">${text}</div>`)}
                ` : nothing}
            </div>`;
    }

    private renderHint(care: CareInfo | null): HTMLTemplateResult | typeof nothing {
        if (care === null) {
            return html`<div class="care-hint">${localize(this._hass, 'care_needs_plant')}</div>`;
        }
        if (care.todo_list === null) {
            return html`<div class="care-hint">${localize(this._hass, 'care_no_list')}</div>`;
        }
        return nothing;
    }

    private renderError(): HTMLTemplateResult | typeof nothing {
        if (!this.careTasks.careError) {
            return nothing;
        }
        return html`<div class="care-hint">${localize(this._hass, 'care_error')}</div>`;
    }

    private renderAllGood(care: CareInfo | null, rows: CareRow[]): HTMLTemplateResult | typeof nothing {
        // Without a list nothing is tracked, and a failed refresh may be hiding something due
        if (care === null || care.todo_list === null || this.careTasks.careError || !nothingDue(rows)) {
            return nothing;
        }
        return html`
            <div class="care-all-good">
                <ha-icon .icon="${'mdi:check-circle-outline'}"></ha-icon>
                <span>${localize(this._hass, 'care_all_good')}</span>
            </div>`;
    }

    private renderBody(stateObj: HomeAssistantEntity): HTMLTemplateResult | typeof nothing {
        const care = this.careTasks.care;
        if (care === undefined) {
            return this.renderError();
        }
        const clock = careClock(this._hass);
        const allRows = this.careTasks.rows(stateObj, clock);
        const shown = rowKeysFromShowCare(this.config?.show_care);
        const showTasks = this.config?.show_tasks ?? true;
        const rows = allRows.filter((row) => (isTaskKey(row.key) ? showTasks : shown.has(row.key)));
        return html`
            <div class="care-body">
                <div class="care-rows">
                    ${this.renderAllGood(care, rows)}
                    ${rows.map((row) => this.renderRow(row, clock))}
                    ${this.renderHint(care)}
                    ${this.renderError()}
                </div>
            </div>`;
    }

    willUpdate(): void {
        // A plant that is gone takes its open dialogs with it
        if (this.config && this._hass && !this.stateObj) {
            this.careTasks.closeDialogs();
            this._careDialogOpen = false;
            this._imageDialogOpen = false;
        }
    }

    render(): HTMLTemplateResult {
        if (!this.config || !this._hass) return html``;

        if (!this.stateObj) {
            return html`
                <hui-warning>
                ${this._hass.localize('ui.panel.lovelace.warning.entity_not_found', { entity: this.config.entity })}
                </hui-warning>
              `;
        }
        const stateObj = this.stateObj;
        const hideSpecies = this.config.hide_species ?? false;
        const hideImage = this.config.hide_image ?? false;
        const haCardCssClass = (careHeaderDisplayType(this.config.display_type) === 'compact' || hideImage) ? "" : "card-margin-top";

        return html`
            <ha-card class="${haCardCssClass}">
            ${renderPlantHeader({
                hass: this._hass,
                stateObj,
                displayType: careHeaderDisplayType(this.config.display_type),
                hideImage,
                hideSpecies,
                name: this.config.name,
                imageUrl: this._resolvedImageUrl,
                badges: html`${renderExtraBadges(this)}${renderBattery(this)}`,
                imageLightbox: shouldEnableImageLightbox(hideImage, this._resolvedImageUrl),
                onImageClick: () => this.openImageDialog(),
                onClick: () => moreInfo(this, stateObj.entity_id),
            })}
            <div class="divider"></div>
            ${this.renderBody(stateObj)}
            </ha-card>
            ${this.careTasks.renderConfirmDialog()}
            ${this._careDialogOpen ? this.renderCareDialog() : html``}
            ${this._imageDialogOpen ? this.renderImageDialog() : html``}
            `;
    }

    static get styles(): CSSResult[] {
        return [style, careStyle, careButtonStyle];
    }
}

// Plant serves its own copy, so another copy may already have defined the card
if (!customElements.get(CARE_CARD_NAME)) {
    customElements.define(CARE_CARD_NAME, FlowerCareCard);
}
