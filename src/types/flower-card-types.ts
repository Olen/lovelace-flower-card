import { LovelaceCardConfig } from "custom-card-helpers";
import { HassEntity } from "home-assistant-js-websocket";

export interface ExtraBar {
    entity: string;   // Any entity with a numeric state
    name?: string;    // Tooltip name (default: the entity's name)
    icon?: string;    // Default: the entity's icon, else mdi:gauge
    min?: number;     // Bar start; red below (default: 0)
    max?: number;     // Bar end; red above (default: 100)
}

export interface ExtraBadge {
    type?: string;        // Badge type discriminator (e.g. "care_info")
    fields?: string[];    // care_info: care fields shown in the popup (default: all)
    title?: string;       // care_info: dialog heading (default: "Care")
    entity?: string;      // Entity ID for sensor/binary_sensor
    attribute?: string;   // Entity attribute to display instead of state (e.g., "last_changed")
    icon?: string;        // Icon to display (default: entity's icon or mdi:information)
    color?: string;       // Color for regular sensors/text
    color_on?: string;    // Color when binary_sensor is "on" (default: green)
    color_off?: string;   // Color when binary_sensor is "off" (default: grey)
    text?: string;        // Static text to display (alternative to entity)
    show_state?: boolean; // Show state value next to icon (default: false)
}

/** One part of a name, composed by Home Assistant (HA 2025.11+). */
export type EntityNameItem =
    | { type: 'entity' | 'device' | 'area' | 'floor' }
    | { type: 'text'; text: string };

/** A card name: typed text, or parts that Home Assistant composes per entity. */
export type CardName = string | EntityNameItem | EntityNameItem[];

export interface FlowerCardConfig extends LovelaceCardConfig {
    entity?: string;
    battery_sensor?: string;
    display_type?: DisplayType;
    hide_units?: boolean;      // Hide value/unit next to bars (default: false for full, true for compact)
    show_limits?: boolean;     // Show min/max values under each bar (default: false)
    bars_per_row?: number;     // Number of bars per row: 1 or 2 (default: 2 for full, 1 for compact)
    name?: CardName;
    hide_species?: boolean;
    hide_image?: boolean;
    extra_badges?: ExtraBadge[];
    extra_bars?: ExtraBar[];
    show_care?: string[];      // selected care_* attribute keys to display (default: none)
    show_next_care?: boolean;  // one line with the most urgent care tasks (default: false)
    battery_warn_level?: number;   // Below this → red (default: 20)
    battery_ok_level?: number;     // Above this → green (default: 40)
}

export type CareDisplayType = 'full' | 'folded' | 'compact';
export const CARE_DISPLAY_TYPES: CareDisplayType[] = ['full', 'folded', 'compact'];

export interface FlowerCareCardConfig extends LovelaceCardConfig {
    entity: string;
    display_type?: CareDisplayType;
    name?: CardName;
    hide_species?: boolean;
    hide_image?: boolean;
    battery_sensor?: string;
    battery_warn_level?: number;
    battery_ok_level?: number;
    extra_badges?: ExtraBadge[];
    show_care?: string[] | null;   // care areas to show (default: all)
    show_tasks?: boolean;          // custom task: items from the to-do list (default: true)
}

export interface FlowerCareAgendaConfig extends LovelaceCardConfig {
    title?: string;
    area?: string;
    floor?: string;
    label?: string;
    exclude_label?: string;
    group_by?: 'due' | 'area';
    days?: number;
    show_care?: string[] | null;   // care types to list (default: all four)
    show_predictions?: boolean;    // default: true
    show_filters?: boolean;        // default: false
    show_tasks?: boolean;          // custom task: items from the to-do list (default: true)
}

export enum DisplayType {
    Full = "full",
    Compact = "compact"
}

// Shape returned to Home Assistant's card picker via `getEntitySuggestion`.
// `label` distinguishes variants when more than one is offered for an entity.
export interface EntitySuggestion<Config extends LovelaceCardConfig = FlowerCardConfig> {
    label?: string;
    config: Config;
}

export interface HomeAssistantEntity extends HassEntity {
    entity_id: string;
    state: string;
}

export interface PlantInfo {
    result: {
        [key: string]: PlantAttribute;
    };
}

export interface PlantAttribute {
    max: number;
    min: number;
    current: number;
    icon: string;
    sensor: string;
    unit_of_measurement: string;
}

export interface Limits {
    max: number;
    min: number;
}

export interface Attribute {
    icon: string;
    sensor: string;
    unit_of_measurement: string;
    display_state: string;
}

export interface DisplayedAttribute extends Attribute {
    current: number;
    limits: Limits;
    name: string;
    label?: string;   // Shown instead of the translated reading name (extra bars)
}

export interface DisplayedAttributes {
    [key: string]: DisplayedAttribute;
}

export interface Icons {
    [key: string]: string;
}

export interface UOM {
    [key: string]: string;
}

export interface UOMT {
    [key: string]: string;
}
