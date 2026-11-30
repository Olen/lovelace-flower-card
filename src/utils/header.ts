import { HTMLTemplateResult, TemplateResult, html, nothing } from 'lit';
import { CardName, DisplayType } from '../types/flower-card-types';
import { missingImage } from './constants';
import { entityDisplayName } from './utils';
import { onActivateKey } from '../care/row-actions';

export interface HeaderParams {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    hass: any;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    stateObj: any;
    displayType: string | undefined;
    hideImage: boolean;
    hideSpecies: boolean;
    name?: CardName;
    imageUrl: string | undefined;
    badges: TemplateResult | typeof nothing;
    imageLightbox: boolean;
    onImageClick?: () => void;
    onClick: () => void;
}

/** The lightbox: the plant's picture enlarged, titled with its name. */
export function renderImageDialog(imageUrl: string | undefined, displayName: string, onClosed: () => void): HTMLTemplateResult {
    return html`
        <ha-dialog open header-title="${displayName}" @closed="${() => onClosed()}">
            <div class="image-dialog">
                <img src="${imageUrl}" alt="${displayName}">
            </div>
        </ha-dialog>
    `;
}

function renderHeaderImage(p: HeaderParams, displayName: string): HTMLTemplateResult {
    const src = p.imageUrl || missingImage;
    if (!p.imageLightbox) {
        return html`<img src="${src}" alt="">`;
    }
    const open = () => p.onImageClick?.();
    return html`<img
        src="${src}"
        class="has-lightbox"
        role="button"
        tabindex="0"
        alt="${displayName}"
        @click="${(e: Event) => {
            e.stopPropagation();
            open();
        }}"
        @keydown="${onActivateKey(open)}">`;
}

export function renderPlantHeader(p: HeaderParams): HTMLTemplateResult {
    const headerCssClass = p.displayType === DisplayType.Compact ? 'header-compact' : 'header';
    const noImageClass = p.hideImage ? ' no-image' : '';
    const displayName = entityDisplayName(p.hass, p.stateObj, p.name);
    const species = p.stateObj.attributes.species;
    const alertIcon = p.stateObj.state.toLowerCase() == 'problem' ? 'alert-circle-outline' : '';

    return html`
            <div class="${headerCssClass}${noImageClass}" @click="${() => p.onClick()}">
                ${!p.hideImage ? renderHeaderImage(p, displayName) : ''}
                <span id="name" role="button" tabindex="0" @keydown="${onActivateKey(() => p.onClick())}"> ${displayName} <ha-icon .icon="mdi:${alertIcon}"></ha-icon>
                </span>
                <span id="battery">${p.badges}</span>
                ${!p.hideSpecies ? html`<span id="species">${species}</span>` : ''}
            </div>`;
}
