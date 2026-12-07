import { fireEvent, formatNumber, FrontendLocaleData, HomeAssistant } from "custom-card-helpers";
import { HassEntityState } from "home-assistant-js-websocket";
import { CardName } from "../types/flower-card-types";

/** The entity's state as a number; NaN when it is blank or not a finite number. */
export const numericState = (state: HassEntityState): number => {
    const text = state.state.trim();
    if (text === "") {
        return NaN;
    }
    const value = Number(text);
    return Number.isFinite(value) ? value : NaN;
};

/** The state as a plain number in the user's format, rounded to the entity's display precision if set. */
export const formatStateNumber = (
    state: HassEntityState,
    locale: FrontendLocaleData | undefined,
    displayPrecision: number | null | undefined,
): string => {
    if (displayPrecision === undefined || displayPrecision === null) {
        return formatNumber(state.state, locale);
    }
    return formatNumber(state.state, locale, {
        minimumFractionDigits: displayPrecision,
        maximumFractionDigits: displayPrecision,
    });
};

export const moreInfo = (element: HTMLElement, entityId: string): void => {
    fireEvent(
        element,
        'hass-more-info',
        { entityId },
        { bubbles: false, composed: true }
    );
};

// getConfigForm is static, so it has no hass of its own; read the language from the page
export const getConfigFormLanguage = (): string => {
    if (typeof document === 'undefined') return 'en';
    return document.documentElement?.lang || 'en';
};

// Media source URL handling
const MEDIA_SOURCE_PREFIX = "media-source://";

interface ResolvedMediaSource {
    url: string;
    mime_type: string;
}

export const isMediaSourceUrl = (url: string | undefined): url is string => {
    return url?.startsWith(MEDIA_SOURCE_PREFIX) ?? false;
};

export const resolveMediaSource = async (
    hass: HomeAssistant,
    mediaContentId: string
): Promise<string> => {
    if (!isMediaSourceUrl(mediaContentId)) {
        return mediaContentId;
    }

    try {
        const result = await hass.callWS<ResolvedMediaSource>({
            type: "media_source/resolve_media",
            media_content_id: mediaContentId,
        });
        return result.url;
    } catch (error) {
        console.error("Failed to resolve media source:", error);
        return ""; // Return empty string on failure, will fall back to missingImage
    }
};

/** Passes the picture URL to `apply`: plain URLs at once, so the first render has them; media-source URLs once resolved. */
export const resolveEntityPicture = (
    hass: HomeAssistant,
    entityPicture: string | undefined,
    apply: (url: string | undefined) => void,
): void => {
    if (!isMediaSourceUrl(entityPicture)) {
        apply(entityPicture || undefined);
        return;
    }
    resolveMediaSource(hass, entityPicture).then(apply);
};

/** True when the thumbnail should open a lightbox (real image present and not hidden). */
export const shouldEnableImageLightbox = (
    hideImage: boolean,
    resolvedImageUrl: string | undefined,
): boolean => !hideImage && !!resolvedImageUrl;

/** The name HA's own cards show: typed text as is, parts composed by HA, else HA's default name. */
export const entityDisplayName = (
    hass: HomeAssistant,
    stateObj: HassEntityState,
    name?: CardName,
): string => {
    if (typeof name === "string" && name) return name;
    const namingHass = hass as HomeAssistant & {
        formatEntityName: (stateObj: HassEntityState, name?: CardName) => string;
    };
    const hasParts = typeof name === "object" && name !== null;
    if (hasParts) {
        return namingHass.formatEntityName(stateObj, name);
    }
    return namingHass.formatEntityName(stateObj);
};

/** The battery badge's colour levels, shown in the editor once a battery sensor is chosen. */
export const batteryLevelFields = () => {
    const levelSelector = { number: { min: 0, max: 100, step: 1, mode: "box", unit_of_measurement: "%" } };
    const visible = { field: "battery_sensor", operator: "exists" };
    return [
        { name: "battery_warn_level", visible, selector: levelSelector },
        { name: "battery_ok_level", visible, selector: levelSelector },
    ];
};

/** The editor's name field: HA's name picker for the chosen entity. */
export const nameSelector = () => ({
    name: "name",
    selector: { entity_name: {} },
    context: { entity: "entity" },
});
