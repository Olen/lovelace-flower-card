import { CSSResult, HTMLTemplateResult, LitElement, html, nothing } from 'lit';
import { property, state } from 'lit/decorators.js';
import { HomeAssistant } from 'custom-card-helpers';
import { style } from './styles';
import { careButtonStyle, nextCareStyle } from './care/styles';
import { careClock, careRowIcon, careRowTitle, CareTasksController } from './care/controller';
import { doneAppearance } from './care/row-actions';
import { alertClasses, CareRow, Clock, nextCareRows } from './care/model';
import { DisplayType, EntitySuggestion, ExtraBadge, FlowerCardConfig, HomeAssistantEntity, PlantInfo } from './types/flower-card-types';
import * as packageJson from '../package.json';
import './flower-care-card';
import './flower-care-agenda';
import { computeCareDialogState, renderAttributes, renderBattery, renderCareDialog, renderCareInfo, renderExtraBadges } from './utils/attributes';
import { validateExtraBars } from './utils/extra-bars';
import { CARD_DOCUMENTATION_URL, CARD_NAME, default_show_bars, getCareFields, getPlantAttributes } from './utils/constants';
import { getHassLanguage, localize } from './localize/localize';
import { renderImageDialog, renderPlantHeader } from './utils/header';
import { batteryLevelFields, entityDisplayName, getConfigFormLanguage, moreInfo, nameSelector, resolveEntityPicture, shouldEnableImageLightbox } from './utils/utils';

console.info(
    `%c FLOWER-CARD %c ${packageJson.version}`,
    'color: cyan; background: black; font-weight: bold;',
    'color: darkblue; background: white; font-weight: bold;'
);


// The bars follow live readings, so their plant/get_info is refreshed this often at most
const READINGS_MAX_AGE_MS = 1000;

// Suggests flower-card in Home Assistant's card picker when a plant entity is
// selected (HA 2026.6+). Returns null for any non-plant entity so the card only
// appears where it makes sense.
export const getEntitySuggestion = (hass: HomeAssistant, entityId: string): EntitySuggestion[] | null => {
    if (entityId.split('.')[0] !== 'plant') {
        return null;
    }
    return [
        { label: localize(hass, 'settings_full'), config: { type: `custom:${CARD_NAME}`, entity: entityId } },
        { label: localize(hass, 'settings_compact'), config: { type: `custom:${CARD_NAME}`, entity: entityId, display_type: DisplayType.Compact } },
    ];
};

/* eslint-disable @typescript-eslint/no-explicit-any */
(window as any).customCards = (window as any).customCards || [];
const alreadyListed = (window as any).customCards.some((card: { type: string }) => card.type === CARD_NAME);
if (!alreadyListed) {
    (window as any).customCards.push({
        type: CARD_NAME,
        name: localize({ language: getConfigFormLanguage() }, 'card_name'),
        preview: true,
        description: 'Custom flower card for https://github.com/Olen/homeassistant-plant',
        documentationURL: CARD_DOCUMENTATION_URL,
        getEntitySuggestion,
    });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export default class FlowerCard extends LitElement {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    @property() _hass?: any;
    @property() config?: FlowerCardConfig;
    @state() private _careDialogOpen = false;
    @state() private _careDialogFields: string[] = [];
    @state() private _careDialogTitle = '';
    @state() private _imageDialogOpen = false;

    private stateObj: HomeAssistantEntity | undefined;
    private previousFetchDate = 0;
    private _lastEntityPicture: string | undefined;
    private _resolvedImageUrl: string | undefined;
    // Only with show_next_care: it subscribes to the plant's to-do list
    private careTasks: CareTasksController | undefined;

    private ownPlantInfo: PlantInfo = { result: {} };

    /** The bars' readings: the care controller's shared fetch when it runs, else the card's own. */
    get plantinfo(): PlantInfo {
        if (this.careTasks === undefined) {
            return this.ownPlantInfo;
        }
        const result = this.careTasks.plantInfo ?? {};
        return { result: result as PlantInfo['result'] };
    }

    set hass(hass: HomeAssistant) {
        this._hass = hass;
        this.careTasks?.update(hass, this.config?.entity);
        this.stateObj = this.config?.entity ? hass.states[this.config.entity] : undefined;

        // Check if entity_picture changed and needs resolution
        const entityPicture = this.stateObj?.attributes.entity_picture;
        if (entityPicture !== this._lastEntityPicture) {
            this._lastEntityPicture = entityPicture;
            this._resolveEntityPicture(hass, entityPicture);
        }

        // With show_next_care the care controller fetches for the bars too; at most once a second, HA is flooded otherwise
        if (this.careTasks === undefined && Date.now() > this.previousFetchDate + READINGS_MAX_AGE_MS) {
            this.previousFetchDate = Date.now();
            this.get_data(hass).then(() => {
                this.requestUpdate();
            });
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
                nameSelector(),
                {
                    name: "battery_sensor",
                    selector: { entity: { domain: "sensor", device_class: "battery" } }
                },
                ...batteryLevelFields(),
                {
                    type: "expandable",
                    name: "",
                    title: localize({ language }, 'settings_bars'),
                    schema: [
                        {
                            name: "show_bars",
                            selector: {
                                select: {
                                    multiple: true,
                                    options: getPlantAttributes(language)
                                }
                            }
                        }
                    ]
                },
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
                                    options: getCareFields(language)
                                }
                            }
                        },
                        {
                            name: "show_next_care",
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
                        },
                        {
                            name: "hide_units",
                            selector: { boolean: {} }
                        },
                        {
                            name: "show_limits",
                            selector: { boolean: {} }
                        }
                    ]
                }
            ],
            assertConfig: (config: FlowerCardConfig) => validateExtraBars(config.extra_bars),
            // Fields left out (entity, name) get HA's own label in the user's language
            computeLabel: (schema: { name: string }): string | undefined => {
                const labels: Record<string, string> = {
                    display_type: localize({ language }, 'settings_display_type'),
                    battery_sensor: localize({ language }, 'settings_battery_sensor'),
                    battery_warn_level: localize({ language }, 'settings_battery_warn_level'),
                    battery_ok_level: localize({ language }, 'settings_battery_ok_level'),
                    show_bars: localize({ language }, 'settings_show_bars'),
                    show_care: localize({ language }, 'settings_show_care_info'),
                    show_next_care: localize({ language }, 'settings_show_next_care'),
                    hide_species: localize({ language }, 'settings_hide_species'),
                    hide_image: localize({ language }, 'settings_hide_image'),
                    hide_units: localize({ language }, 'settings_hide_units'),
                    show_limits: localize({ language }, 'settings_show_limits')
                };
                return labels[schema.name];
            }
        };
    }

    static getStubConfig(ha: HomeAssistant) {
        const isPlant = (entity: unknown): entity is HomeAssistantEntity => {
            return typeof entity === 'object' && entity !== null &&
                'entity_id' in entity &&
                typeof (entity as HomeAssistantEntity).entity_id === 'string' &&
                (entity as HomeAssistantEntity).entity_id.startsWith('plant.');
        };
        let supportedEntities: HomeAssistantEntity[] = [];
        try {
            supportedEntities = Object.values(ha.states).filter(isPlant);
        }
        catch (e) {
            console.info(`Unable to get ha-data: ${e}`);
        }
        const entity = supportedEntities.length > 0 ? supportedEntities[0].entity_id : 'plant.my_plant';

        return {
            entity: entity,
            battery_sensor: "sensor.myflower_battery",
            show_bars: default_show_bars
        }
    }

    setConfig(config: FlowerCardConfig): void {
        if (!config.entity) {
            throw new Error("You need to define an entity");
        }
        validateExtraBars(config.extra_bars);

        this.config = config;
        this.syncCareTasks();
    }

    private syncCareTasks(): void {
        const wanted = this.config?.show_next_care === true;
        if (wanted && this.careTasks === undefined) {
            this.careTasks = new CareTasksController(this, 'Flower card', READINGS_MAX_AGE_MS);
            if (this._hass) {
                this.careTasks.update(this._hass, this.config?.entity);
            }
        } else if (!wanted && this.careTasks !== undefined) {
            this.careTasks.dispose();
            this.careTasks = undefined;
        }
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
        const entity = this.config?.entity;
        const attributes = entity ? this._hass?.states[entity]?.attributes : undefined;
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

    willUpdate(): void {
        // A plant that is gone takes its open dialogs with it
        if (this.config && this._hass && !this.stateObj) {
            this._careDialogOpen = false;
            this._imageDialogOpen = false;
            this.careTasks?.closeDialogs();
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
        const imageLightbox = shouldEnableImageLightbox(hideImage, this._resolvedImageUrl);
        const haCardCssClass = (this.config.display_type === DisplayType.Compact || hideImage) ? "" : "card-margin-top";

        return html`
            <ha-card class="${haCardCssClass}">
            ${renderPlantHeader({
                hass: this._hass,
                stateObj,
                displayType: this.config.display_type,
                hideImage,
                hideSpecies,
                name: this.config.name,
                imageUrl: this._resolvedImageUrl,
                badges: html`${renderExtraBadges(this)}${renderBattery(this)}`,
                imageLightbox,
                onImageClick: () => this.openImageDialog(),
                onClick: () => moreInfo(this, stateObj.entity_id),
            })}
            <div class="divider"></div>
            ${renderAttributes(this)}
            ${this.renderNextCare(stateObj)}
            ${renderCareInfo(this)}
            </ha-card>
            ${this.careTasks === undefined ? nothing : this.careTasks.renderConfirmDialog()}
            ${this._careDialogOpen ? this.renderCareDialog() : html``}
            ${this._imageDialogOpen ? this.renderImageDialog() : html``}
            `;
    }

    private renderNextCareItem(careTasks: CareTasksController, row: CareRow, clock: Clock): HTMLTemplateResult {
        return html`
            <div class="next-care-item ${alertClasses(row)}">
                <ha-icon .icon="${careRowIcon(row)}"></ha-icon>
                <span>${careRowTitle(this._hass, row)}: ${careTasks.statusText(row, clock)}</span>
                ${row.done === null ? nothing : html`
                    <ha-button size="s" appearance="${doneAppearance(row.done)}" @click="${() => careTasks.pressDone(row)}">
                        ${localize(this._hass, 'care_done')}
                    </ha-button>`}
            </div>`;
    }

    private renderNextCare(stateObj: HomeAssistantEntity): HTMLTemplateResult | typeof nothing {
        const careTasks = this.careTasks;
        if (careTasks === undefined || careTasks.care === undefined) {
            return nothing;
        }
        const clock = careClock(this._hass);
        const rows = nextCareRows(careTasks.rows(stateObj, clock), clock);
        if (rows.length === 0) {
            return nothing;
        }
        return html`<div class="next-care">${rows.map((row) => this.renderNextCareItem(careTasks, row, clock))}</div>`;
    }

    async get_data(hass: HomeAssistant): Promise<void> {
        try {
            this.ownPlantInfo = await hass.callWS({
                type: "plant/get_info",
                entity_id: this.config?.entity,
            });
        } catch (err) {
            console.warn(`Flower card: Failed to fetch data for ${this.config?.entity}:`, err);
            if (!this.ownPlantInfo || !this.ownPlantInfo.result || Object.keys(this.ownPlantInfo.result).length === 0) {
                this.ownPlantInfo = { result: {} };
            }
        }
    }

    getCardSize(): number {
        return 5;
    }

    getGridOptions() {
        // Below half a section the bars and their values no longer fit
        return { columns: 12, min_columns: 6, rows: 'auto' };
    }

    static get styles(): CSSResult[] {
        return [style, careButtonStyle, nextCareStyle];
    }
}

// Plant serves its own copy, so another copy may already have defined the card
if (!customElements.get(CARD_NAME)) {
    customElements.define(CARD_NAME, FlowerCard);
}
