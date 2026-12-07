import { describe, it, expect } from 'vitest';
import { entityDisplayName, formatStateNumber, numericState, shouldEnableImageLightbox } from '../src/utils/utils';
import type { HomeAssistant } from 'custom-card-helpers';
import type { HassEntityState } from 'home-assistant-js-websocket';

describe('shouldEnableImageLightbox', () => {
  it('is true when not hidden and a real URL is present', () => {
    expect(shouldEnableImageLightbox(false, 'https://example.com/plant.jpg')).toBe(true);
    expect(shouldEnableImageLightbox(false, '/local/plant.jpg')).toBe(true);
  });
  it('is false when the image is hidden, even with a URL', () => {
    expect(shouldEnableImageLightbox(true, 'https://example.com/plant.jpg')).toBe(false);
  });
  it('is false when there is no resolved URL', () => {
    expect(shouldEnableImageLightbox(false, undefined)).toBe(false);
    expect(shouldEnableImageLightbox(false, '')).toBe(false);
  });
});

describe('entityDisplayName', () => {
  const stateObj = { entity_id: 'plant.monstera', attributes: {} } as unknown as HassEntityState;
  const hass = {
    formatEntityName: (s: HassEntityState, name?: unknown) =>
      name === undefined ? `default ${s.entity_id}` : `parts ${JSON.stringify(name)}`,
  } as unknown as HomeAssistant;
  const parts = [{ type: 'area' }, { type: 'device' }] as const;

  it('keeps a typed name as is', () => {
    expect(entityDisplayName(hass, stateObj, 'Monstera')).toBe('Monstera');
  });
  it('shows HA\'s default name when no name is set', () => {
    expect(entityDisplayName(hass, stateObj)).toBe('default plant.monstera');
    expect(entityDisplayName(hass, stateObj, '')).toBe('default plant.monstera');
  });
  it('passes a list of parts to formatEntityName', () => {
    expect(entityDisplayName(hass, stateObj, [...parts])).toBe('parts [{"type":"area"},{"type":"device"}]');
  });
  it('passes a single part to formatEntityName', () => {
    expect(entityDisplayName(hass, stateObj, { type: 'area' })).toBe('parts {"type":"area"}');
  });
});

describe('numericState', () => {
  const withState = (state: string) => ({ entity_id: 'sensor.x', state, attributes: {} }) as unknown as HassEntityState;

  it('reads a number', () => {
    expect(numericState(withState('42.5'))).toBe(42.5);
    expect(numericState(withState('-3'))).toBe(-3);
  });

  it('is NaN for blank, non-numeric and infinite states', () => {
    for (const state of ['', '  ', 'unavailable', 'unknown', 'Infinity', '-Infinity']) {
      expect(numericState(withState(state))).toBeNaN();
    }
  });
});

describe('formatStateNumber', () => {
  const withState = (state: string) => ({ entity_id: 'sensor.x', state, attributes: {} }) as unknown as HassEntityState;
  const english = { language: 'en', number_format: 'language' } as never;
  const decimalComma = { language: 'en', number_format: 'decimal_comma' } as never;

  it('keeps the decimals of the state without a display precision', () => {
    expect(formatStateNumber(withState('5.20'), english, undefined)).toBe('5.20');
    expect(formatStateNumber(withState('1830'), english, null)).toBe('1,830');
  });

  it('rounds to the display precision', () => {
    expect(formatStateNumber(withState('21.456'), english, 1)).toBe('21.5');
    expect(formatStateNumber(withState('21'), english, 2)).toBe('21.00');
  });

  it("uses the user's number format", () => {
    expect(formatStateNumber(withState('1234.5'), decimalComma, undefined)).toBe('1.234,5');
  });

  it('keeps the sign of a negative value in Norwegian', () => {
    const norwegian = { language: 'nb', number_format: 'language' } as never;
    expect(formatStateNumber(withState('-3.5'), norwegian, 1)).toBe('−3,5');
  });
});
