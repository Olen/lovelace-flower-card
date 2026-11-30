import { HTMLTemplateResult, html, nothing } from 'lit';
import { CareRow, DoneAction } from './model';
import { HassLanguageContext, localize } from '../localize/localize';

export const SNOOZE_CHOICES: { days: number; label: string }[] = [
    { days: 1, label: 'care_snooze_1d' },
    { days: 3, label: 'care_snooze_3d' },
    { days: 7, label: 'care_snooze_1w' },
];

export interface RowActionHandlers {
    toggleSnoozeMenu: () => void;
    pressDone: () => void;
}

function stopped(handler: () => void): (event: Event) => void {
    // The care card's row head toggles on click; the buttons sit inside it
    return (event: Event) => {
        event.stopPropagation();
        handler();
    };
}

/** ha-button's look for a row's Done: filled when the task is due, outlined before. */
export function doneAppearance(done: DoneAction): 'accent' | 'outlined' {
    if (done.emphasis === 'solid') {
        return 'accent';
    }
    return 'outlined';
}

/** Makes a clickable element answer Enter and Space the way a button does. */
export function onActivateKey(handler: () => void): (event: KeyboardEvent) => void {
    return (event: KeyboardEvent) => {
        // Keys pressed on a nested button bubble up here; those belong to the button
        if (event.target !== event.currentTarget) {
            return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            handler();
        }
    };
}

/** The ⏰ and Done buttons of a care row, shared by the care card and the agenda. */
export function renderRowActions(hass: HassLanguageContext, row: CareRow, handlers: RowActionHandlers): HTMLTemplateResult {
    const snoozeLabel = localize(hass, 'care_snooze');
    return html`
        <span class="care-row-actions">
            ${row.snooze === null ? nothing : html`
                <button class="care-icon-button" title="${snoozeLabel}" aria-label="${snoozeLabel}"
                    @click="${stopped(handlers.toggleSnoozeMenu)}">
                    <ha-icon .icon="${'mdi:alarm-snooze'}"></ha-icon>
                </button>`}
            ${row.done === null ? nothing : html`
                <ha-button size="s" appearance="${doneAppearance(row.done)}" @click="${stopped(handlers.pressDone)}">
                    ${localize(hass, 'care_done')}
                </ha-button>`}
        </span>`;
}

/** The +1 day / +3 days / +1 week choices under a row whose snooze menu is open. */
export function renderSnoozeMenu(hass: HassLanguageContext, row: CareRow, open: boolean, snooze: (days: number) => void): HTMLTemplateResult | typeof nothing {
    // The row may have lost its snooze (Done, or an update) while the menu was open
    if (!open || row.snooze === null) {
        return nothing;
    }
    return html`
        <div class="care-snooze-menu">
            ${SNOOZE_CHOICES.map((choice) => html`
                <ha-button size="s" appearance="outlined" @click="${stopped(() => snooze(choice.days))}">
                    +${localize(hass, choice.label)}
                </ha-button>`)}
        </div>`;
}
