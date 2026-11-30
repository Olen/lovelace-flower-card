import { DisplayType, DisplayedAttribute, DisplayedAttributes, ExtraBadge, Limits } from "../types/flower-card-types";
import { HTMLTemplateResult, TemplateResult, html } from "lit";
import { HassEntity } from "home-assistant-js-websocket";
import { FrontendLocaleData, formatNumber } from "custom-card-helpers";
import { careFields, careIcons, default_show_bars, getCareFields } from "./constants";
import { getHassLanguage, localize, localizeReading } from "../localize/localize";
import { entityDisplayName, formatStateNumber, moreInfo, numericState } from "./utils";
import { extraBarAttributes } from "./extra-bars";
import { onActivateKey } from "../care/row-actions";
import FlowerCard from "../flower-card";

/** The badge options both cards share. */
export interface BadgeConfig {
    battery_sensor?: string;
    battery_warn_level?: number;
    battery_ok_level?: number;
    extra_badges?: ExtraBadge[];
}

/** What the battery and extra badges need from the card that shows them. */
export interface BadgeHost extends HTMLElement {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    _hass?: any;
    config?: BadgeConfig;
    openCareDialog(badge: ExtraBadge): void;
}

export interface CareEntry {
    key: string;
    label: string;
    icon: string;
    text: string;
}

// Pure selection: returns the care fields to render, in careFields order,
// for the selected keys that have non-empty text on the entity.
export const selectCareInfo = (
    attributes: Record<string, unknown> | undefined,
    showCare: string[] | undefined,
    language = 'en',
): CareEntry[] => {
    if (!attributes || !showCare || showCare.length === 0) return [];
    return getCareFields(language)
        .filter(field => showCare.includes(field.value))
        .map(field => ({
            key: field.value,
            label: field.label,
            icon: careIcons[field.value],
            text: attributes[field.value],
        }))
        .filter((entry): entry is CareEntry =>
            typeof entry.text === 'string' && entry.text.trim() !== '');
};

export const renderCareItems = (entries: CareEntry[]): TemplateResult => html`
    ${entries.map(entry => html`
        <div class="care-item">
            <div class="care-heading">
                <ha-icon .icon="${entry.icon}"></ha-icon>
                <span>${entry.label}</span>
            </div>
            <div class="care-text">${entry.text}</div>
        </div>
    `)}
`;

export const renderCareInfo = (card: FlowerCard): TemplateResult => {
    const config = card.config;
    if (!config) return html``;

    const entity = config.entity;
    const attributes = entity ? card._hass.states[entity]?.attributes : undefined;
    const entries = selectCareInfo(attributes, config.show_care, getHassLanguage(card._hass));
    if (entries.length === 0) return html``;

    return html`
        <div class="care-info">
            ${renderCareItems(entries)}
        </div>
    `;
};

/** The care-info badge's popup: the chosen care fields of the plant, or a note when it has none. */
export const renderCareDialog = (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    hass: any,
    attributes: Record<string, unknown> | undefined,
    fields: string[],
    title: string,
    onClosed: () => void,
): HTMLTemplateResult => {
    const language = getHassLanguage(hass);
    const entries = selectCareInfo(attributes, fields, language);
    // ha-dialog takes its title from header-title; older HA read heading
    return html`
        <ha-dialog
            open
            header-title="${title}"
            heading="${title}"
            @closed="${() => onClosed()}"
        >
            ${entries.length > 0
                ? html`<div class="care-info care-info--dialog">${renderCareItems(entries)}</div>`
                : html`<div class="care-info-empty">${localize({ language }, 'no_care_info')}</div>`}
        </ha-dialog>
    `;
};

/** Discriminator value for the care-info badge (extra_badges: - type: care_info). */
export const CARE_BADGE_TYPE = 'care_info';

/** True when an extra_badges item is the care-info badge. */
export const isCareBadge = (badge: ExtraBadge): boolean => badge.type === CARE_BADGE_TYPE;

/** Popup field list for a care badge: its `fields`, or ALL care fields when omitted. */
export const resolveCareBadgeFields = (badge: ExtraBadge): string[] =>
    badge.fields ?? careFields.map(f => f.value);

/** Open-dialog state derived from a tapped care badge. */
export const computeCareDialogState = (
    badge: ExtraBadge,
    language = 'en',
): { open: boolean; fields: string[]; title: string } => ({
    open: true,
    fields: resolveCareBadgeFields(badge),
    title: badge.title ?? localize({ language }, 'care'),
});

/** Badge icon/color/tooltip for a care badge, with defaults. */
export const careBadgeVisual = (
    badge: ExtraBadge,
    language = 'en',
): { icon: string; color: string; tip: string } => ({
    icon: badge.icon ?? 'mdi:sprout',
    color: badge.color ?? 'var(--secondary-text-color)',
    tip: badge.title ?? localize({ language }, 'care'),
});

export const renderCareBadge = (card: BadgeHost, badge: ExtraBadge): TemplateResult => {
    const { icon, color, tip } = careBadgeVisual(badge, getHassLanguage(card._hass));
    const open = () => card.openCareDialog(badge);
    return html`
        <div class="extra-badge tooltip" role="button" tabindex="0" aria-label="${tip}"
            @click="${(e: Event) => { e.stopPropagation(); open(); }}" @keydown="${onActivateKey(open)}">
            <div class="tip" style="text-align:center;">${tip}</div>
            <ha-icon .icon="${icon}" style="color: ${color}"></ha-icon>
        </div>
    `;
};

/**
 * Check if a unit indicates PPFD (not lux).
 * Covers: µmol/s⋅m², μmol/s⋅m², mol/s⋅m², etc.
 */
export const isPpfdUnit = (unit: string | undefined | null): boolean => {
    if (!unit) return false;
    const lowerUnit = unit.toLowerCase();
    return lowerUnit.includes('mol');
};

const BATTERY_ICONS: { threshold: number; icon: string }[] = [
    { threshold: 90, icon: "mdi:battery" },
    { threshold: 80, icon: "mdi:battery-90" },
    { threshold: 70, icon: "mdi:battery-80" },
    { threshold: 60, icon: "mdi:battery-70" },
    { threshold: 50, icon: "mdi:battery-60" },
    { threshold: 40, icon: "mdi:battery-50" },
    { threshold: 30, icon: "mdi:battery-40" },
    { threshold: 20, icon: "mdi:battery-30" },
    { threshold: 10, icon: "mdi:battery-20" },
    { threshold: 0, icon: "mdi:battery-10" },
];
const BATTERY_EMPTY_ICON = "mdi:battery-alert-variant-outline";

/** The battery badge's icon and theme colour for a charge in percent. */
export const batteryLevel = (state: number, warnLevel: number, okLevel: number): { icon: string; color: string } => {
    const level = BATTERY_ICONS.find(({ threshold }) => state > threshold);
    const icon = level === undefined ? BATTERY_EMPTY_ICON : level.icon;
    let color: string;
    if (state >= okLevel) {
        color = "var(--success-color, #43a047)";
    } else if (state >= warnLevel) {
        color = "var(--warning-color, #ffa600)";
    } else {
        color = "var(--error-color, #db4437)";
    }
    return { icon, color };
};

export const renderBattery = (card: BadgeHost) => {
    const config = card.config;
    if(!config?.battery_sensor) return html``;
    const batterySensor = config.battery_sensor;

    const battery_sensor = card._hass.states[batterySensor];
    if(!battery_sensor) return html``;

    const state = parseInt(battery_sensor.state);
    const { icon, color } = batteryLevel(state, config.battery_warn_level ?? 20, config.battery_ok_level ?? 40);

    const open = () => moreInfo(card, batterySensor);
    return html`
        <div class="battery tooltip" role="button" tabindex="0" aria-label="${state}%"
            @click="${(e: Event) => { e.stopPropagation(); open(); }}" @keydown="${onActivateKey(open)}">
            <div class="tip" style="text-align:center;">${state}%</div>
            <ha-icon .icon="${icon}" style="color: ${color}"></ha-icon>
        </div>
    `;
}

export const renderExtraBadge = (card: BadgeHost, badge: ExtraBadge) => {
    // Care info badge - opens a dialog with care details
    if (isCareBadge(badge)) {
        return renderCareBadge(card, badge);
    }

    // Handle static text badge
    if (badge.text) {
        const hideIcon = badge.icon?.toLowerCase() === 'none';
        const color = badge.color || "var(--secondary-text-color)";

        // If icon is "none" and show_state is true, show text only (no icon space)
        if (hideIcon && badge.show_state) {
            return html`
                <div class="extra-badge tooltip">
                    <div class="tip" style="text-align:center;">${badge.text}</div>
                    <span class="badge-text" style="color: ${color}">${badge.text}</span>
                </div>
            `;
        }

        const icon = hideIcon ? "" : (badge.icon || "mdi:information");
        return html`
            <div class="extra-badge tooltip">
                <div class="tip" style="text-align:center;">${badge.text}</div>
                ${!hideIcon ? html`<ha-icon .icon="${icon}" style="color: ${color}"></ha-icon>` : ''}
                ${badge.show_state ? html`<span class="badge-text">${badge.text}</span>` : ''}
            </div>
        `;
    }

    // Handle icon-only badge (no entity, no text)
    if (!badge.entity && badge.icon) {
        const color = badge.color || "var(--secondary-text-color)";
        return html`
            <div class="extra-badge">
                <ha-icon .icon="${badge.icon}" style="color: ${color}"></ha-icon>
            </div>
        `;
    }

    // Handle entity-based badge
    if (!badge.entity) return html``;
    const badgeEntity = badge.entity;

    const entity = card._hass.states[badgeEntity];
    if (!entity) return html``;

    const isBinarySensor = badgeEntity.startsWith('binary_sensor.');
    const state = entity.state;
    const friendlyName = entityDisplayName(card._hass, entity);

    // Determine icon - use provided icon, entity's custom icon, or derive from device_class
    let icon = badge.icon || entity.attributes.icon;
    if (!icon) {
        if (isBinarySensor) {
            // Default icons based on device_class for binary sensors
            const deviceClass = entity.attributes.device_class;
            const isOn = state === 'on';
            const binaryIcons: Record<string, [string, string]> = {
                battery: ['mdi:battery', 'mdi:battery-outline'],
                battery_charging: ['mdi:battery-charging', 'mdi:battery'],
                cold: ['mdi:snowflake', 'mdi:snowflake-off'],
                connectivity: ['mdi:check-network-outline', 'mdi:close-network-outline'],
                door: ['mdi:door-open', 'mdi:door-closed'],
                garage_door: ['mdi:garage-open', 'mdi:garage'],
                gas: ['mdi:alert-circle', 'mdi:check-circle'],
                heat: ['mdi:fire', 'mdi:fire-off'],
                light: ['mdi:brightness-7', 'mdi:brightness-5'],
                lock: ['mdi:lock-open', 'mdi:lock'],
                moisture: ['mdi:water', 'mdi:water-off'],
                motion: ['mdi:motion-sensor', 'mdi:motion-sensor-off'],
                moving: ['mdi:arrow-right', 'mdi:octagon'],
                occupancy: ['mdi:home', 'mdi:home-outline'],
                opening: ['mdi:square-outline', 'mdi:square'],
                plug: ['mdi:power-plug', 'mdi:power-plug-off'],
                power: ['mdi:power', 'mdi:power-off'],
                presence: ['mdi:home', 'mdi:home-outline'],
                problem: ['mdi:alert-circle', 'mdi:check-circle'],
                running: ['mdi:play', 'mdi:stop'],
                safety: ['mdi:alert-circle', 'mdi:check-circle'],
                smoke: ['mdi:smoke-detector-alert', 'mdi:smoke-detector'],
                sound: ['mdi:music-note', 'mdi:music-note-off'],
                tamper: ['mdi:alert-circle', 'mdi:check-circle'],
                update: ['mdi:package-up', 'mdi:package'],
                vibration: ['mdi:vibrate', 'mdi:vibrate-off'],
                window: ['mdi:window-open', 'mdi:window-closed'],
            };
            if (deviceClass && binaryIcons[deviceClass]) {
                icon = isOn ? binaryIcons[deviceClass][0] : binaryIcons[deviceClass][1];
            } else {
                icon = isOn ? 'mdi:checkbox-marked-circle' : 'mdi:checkbox-blank-circle-outline';
            }
        } else {
            icon = 'mdi:information';
        }
    }

    // Determine color based on entity type
    let color: string;
    if (isBinarySensor && !badge.attribute) {
        const isOn = state === 'on';
        color = isOn
            ? (badge.color_on || "var(--primary-color)")
            : (badge.color_off || "var(--disabled-text-color)");
    } else {
        color = badge.color || "var(--secondary-text-color)";
    }

    // Get display value - either attribute or state
    let displayValue: string;
    let tooltipLabel: string;

    if (badge.attribute) {
        // Handle attribute display
        const attrValue = entity.attributes[badge.attribute];
        tooltipLabel = badge.attribute;

        if (attrValue === undefined || attrValue === null) {
            displayValue = "N/A";
        } else if (badge.attribute === 'last_changed' || badge.attribute === 'last_updated') {
            // Format date/time attributes from entity root (not attributes object)
            const dateValue = badge.attribute === 'last_changed' ? entity.last_changed : entity.last_updated;
            if (dateValue) {
                const date = new Date(dateValue);
                displayValue = date.toLocaleString();
            } else {
                displayValue = String(attrValue);
            }
        } else {
            // Use formatEntityAttributeValue if available, otherwise stringify
            if (card._hass.formatEntityAttributeValue) {
                displayValue = card._hass.formatEntityAttributeValue(entity, badge.attribute);
            } else {
                displayValue = String(attrValue);
            }
        }
    } else {
        // Handle state display
        tooltipLabel = friendlyName;
        displayValue = card._hass.formatEntityState(entity);
    }

    // Build tooltip text
    const tooltipText = `${tooltipLabel}: ${displayValue}`;

    const open = () => moreInfo(card, badgeEntity);
    return html`
        <div class="extra-badge tooltip" role="button" tabindex="0" aria-label="${tooltipText}"
            @click="${(e: Event) => { e.stopPropagation(); open(); }}" @keydown="${onActivateKey(open)}">
            <div class="tip" style="text-align:center;">${tooltipText}</div>
            <ha-icon .icon="${icon}" style="color: ${color}"></ha-icon>
            ${badge.show_state ? html`<span class="badge-text">${displayValue}</span>` : ''}
        </div>
    `;
}

export const renderExtraBadges = (card: BadgeHost) => {
    const extraBadges = card.config?.extra_badges;
    if (!extraBadges || extraBadges.length === 0) {
        return html``;
    }

    return extraBadges.map(badge => renderExtraBadge(card, badge));
}

// HA's own formatter writes durations and money with their unit, which the bar shows separately.
const formatBarValue = (card: FlowerCard, state: HassEntity): string =>
    formatStateNumber(state, card._hass.locale, card._hass.entities[state.entity_id]?.display_precision);

export const renderAttributes = (card: FlowerCard): TemplateResult[] => {
    const displayed: DisplayedAttributes = {};
    const monitored = card.config?.show_bars || default_show_bars;

    if (card.plantinfo && card.plantinfo.result) {
        const result = card.plantinfo.result;
        for (const elem of monitored) {
            if (result[elem]) {
                try {
                    const { max, min, current, icon, sensor } = result[elem];
                    const entityState = card._hass.states[sensor];
                    if (!entityState) continue;
                    const display_state = Number.isNaN(numericState(entityState))
                        ? ""
                        : formatBarValue(card, entityState);
                    // Get unit from entity state attributes (respects user customizations)
                    const unit_of_measurement = entityState?.attributes?.unit_of_measurement || result[elem].unit_of_measurement || "";
                    const limits: Limits = { max: Number(max), min: Number(min) };
                    displayed[elem] = {
                        name: elem,
                        current: Number(current),
                        limits,
                        icon: String(icon),
                        sensor: String(sensor),
                        unit_of_measurement: String(unit_of_measurement),
                        display_state
                    };
                } catch (e) {
                    console.warn(`Flower card: Error processing ${elem}:`, e);
                }
            }
        }
    }

    const extraBars = extraBarAttributes(
        card.config?.extra_bars ?? [],
        card._hass.states,
        (state) => formatBarValue(card, state),
        (state) => entityDisplayName(card._hass, state),
    );
    return renderAttributeChunks(card, { ...displayed, ...extraBars });
}

const DLI_UNIT = html`<math style="display: inline-grid;" xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mfrac><mrow><mn>mol</mn></mrow><mrow><mn>d</mn><mn>⋅</mn><msup><mn>m</mn><mn>2</mn></msup></mrow></mfrac></mrow></math>`;

/** Format a min/max threshold with the user's thousands/decimal separators, keeping all decimals. */
export const formatLimit = (value: number, locale?: FrontendLocaleData): string =>
    formatNumber(value, locale, { maximumFractionDigits: 10 });

export const renderAttribute = (card: FlowerCard, attr: DisplayedAttribute) => {
    const { max, min } = attr.limits;
    const unitTooltip = attr.unit_of_measurement;
    const logScale = attr.unit_of_measurement === 'lx';
    const icon = attr.icon || "mdi:help-circle-outline";
    const val = attr.current ?? 0;
    const aval = !isNaN(val) && val !== null && val !== undefined;
    const display_val = attr.display_state;
    // For log scale, use linear if value or min is 0 (log(0) is undefined)
    const useLinear = !logScale || val <= 0 || min <= 0;
    const pct = useLinear
        ? 100 * Math.max(0, Math.min(1, (val - min) / (max - min)))
        : 100 * Math.max(0, Math.min(1, (Math.log(val) - Math.log(min)) / (Math.log(max) - Math.log(min))));
    const translatedName = attr.label ?? localizeReading(card._hass, attr.name);
    const toolTip = aval
        ? html`${translatedName}: ${val} ${unitTooltip}<br>(${min} ~ ${max} ${unitTooltip})`
        : card._hass.localize('state.default.unavailable');
    const label = (attr.name === 'dli' || attr.name === 'dli_24h') ? DLI_UNIT : unitTooltip;
    // Determine settings with explicit overrides taking precedence over display_type defaults
    const isCompact = card.config?.display_type === DisplayType.Compact;
    const barsPerRow = card.config?.bars_per_row ?? (isCompact ? 1 : 2);
    const showUnits = !(card.config?.hide_units ?? isCompact);
    const showLimits = card.config?.show_limits ?? false;
    const useFullWidth = barsPerRow === 1;

    // In full-width mode, mark when the value/unit header is shown so the
    // bar can leave room for it (see .has-units in styles.ts).
    const attributeCssClass = `attribute tooltip ${useFullWidth ? 'width-100' : ''}${useFullWidth && showUnits ? ' has-units' : ''}${showLimits ? ' has-limits' : ''}`;

    const open = () => moreInfo(card, attr.sensor);
    const ariaLabel = aval ? `${translatedName}: ${display_val} ${unitTooltip}` : `${translatedName}: ${card._hass.localize('state.default.unavailable')}`;
    return html`
        <div class="${attributeCssClass}" role="button" tabindex="0" aria-label="${ariaLabel}"
            @click="${open}" @keydown="${onActivateKey(open)}">
            <div class="tip" style="text-align:center;">${toolTip}</div>
            <ha-icon .icon="${icon}"></ha-icon>
            <div class="meter red">
                <span class="${
                    aval ? (val < min || val > max ? "bad" : "good") : "unavailable"
                }" style="width: 100%;"></span>
            </div>
            <div class="meter-wrap">
                <div class="meter green">
                    <span class="${
                        aval ? (val > max ? "bad" : "good") : "unavailable"
                    }" style="width:${aval ? pct : "0"}%;"></span>
                </div>
                ${showLimits ? html`<div class="limits"><span class="min">${formatLimit(min, card._hass?.locale)}</span><span class="max">${formatLimit(max, card._hass?.locale)}</span></div>` : ''}
            </div>
            <div class="meter red">
                <span class="bad" style="width:${
                    aval ? (val > max ? 100 : 0) : "0"
                }%;"></span>
            </div>
            ${showUnits ? html`<div class="header"><span class="value">${display_val}</span>&nbsp;<span class='unit'>${label}</span></div>` : ''}
        </div>
    `;
};

export const getChunkedDisplayed = (displayed: DisplayedAttributes, attributesPerRow: number) => {
    return Object.values(displayed).reduce((acc, curr, i) => {
      const index = Math.floor(i / attributesPerRow);
      if (!acc[index]) {
        acc[index] = [];
      }
      acc[index].push(curr);
      return acc;
    }, [] as DisplayedAttribute[][]);
}

export const renderAttributeChunks = (card: FlowerCard, displayed: DisplayedAttributes): TemplateResult[] => {
    const isCompact = card.config?.display_type === DisplayType.Compact;
    const barsPerRow = card.config?.bars_per_row ?? (isCompact ? 1 : 2);
    const useFullWidth = barsPerRow === 1;

    const chunkedDisplayed = getChunkedDisplayed(displayed, barsPerRow);
    const attributeCssClass = `attributes ${useFullWidth ? 'width-100' : ''}`;

    return chunkedDisplayed.map((chunk) => {
      return html`<div class="${attributeCssClass}">${chunk.map((item: DisplayedAttribute) => {
        return item ? html`${renderAttribute(card, item)}` : '';
      })}</div>`;
    }).flat();
  }

