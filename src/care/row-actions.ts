import { HTMLTemplateResult, html, nothing } from 'lit';
import { CareRow, Clock, DoneAction, earliestSnoozeDate, skipInterval } from './model';
import { HassLanguageContext, localize, localizeWith } from '../localize/localize';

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

export interface SnoozeMenuHandlers {
    snooze: (days: number) => void;
    snoozeUntil: (date: string) => void;
    skip: () => void;
}

function submitDate(snoozeUntil: (date: string) => void): (event: SubmitEvent) => void {
    return (event: SubmitEvent) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const input = form.elements.namedItem('date') as HTMLInputElement;
        snoozeUntil(input.value);
    };
}

// ha-button cannot submit a form from inside our shadow root; requestSubmit keeps the date field's checks
function submitOwnForm(event: Event): void {
    event.stopPropagation();
    const form = (event.currentTarget as HTMLElement).closest('form');
    if (form === null) {
        throw new Error('The Set button is not inside the date form');
    }
    form.requestSubmit();
}

function renderSkip(hass: HassLanguageContext, row: CareRow, skip: () => void): HTMLTemplateResult | typeof nothing {
    const interval = skipInterval(row);
    if (interval === null) {
        return nothing;
    }
    const hint = localizeWith(hass, 'care_skip_hint', { n: interval });
    return html`
        <ha-button size="s" appearance="outlined" title="${hint}" aria-label="${hint}" @click="${stopped(skip)}">
            ${localize(hass, 'care_skip')}
        </ha-button>`;
}

/** The +1 day / +3 days / +1 week choices, Skip on a schedule, and a date field under a row whose snooze menu is open. */
export function renderSnoozeMenu(
    hass: HassLanguageContext,
    row: CareRow,
    open: boolean,
    clock: Clock,
    handlers: SnoozeMenuHandlers,
): HTMLTemplateResult | typeof nothing {
    // The row may have lost its snooze (Done, or an update) while the menu was open
    if (!open || row.snooze === null) {
        return nothing;
    }
    // A native date field: HA's own date picker is not loaded on every dashboard
    return html`
        <div class="care-snooze-menu">
            ${SNOOZE_CHOICES.map((choice) => html`
                <ha-button size="s" appearance="outlined" @click="${stopped(() => handlers.snooze(choice.days))}">
                    +${localize(hass, choice.label)}
                </ha-button>`)}
            ${renderSkip(hass, row, handlers.skip)}
            <form class="care-snooze-date" @submit="${submitDate(handlers.snoozeUntil)}">
                <input type="date" name="date" required min="${earliestSnoozeDate(clock)}"
                    aria-label="${localize(hass, 'care_snooze_pick')}" title="${localize(hass, 'care_snooze_pick')}">
                <ha-button size="s" appearance="outlined" @click="${submitOwnForm}">${localize(hass, 'care_snooze_set')}</ha-button>
            </form>
        </div>`;
}
