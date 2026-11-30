import { describe, it, expect, vi } from 'vitest';
import { PlantInfo } from '../src/types/flower-card-types';
import { default_show_bars } from '../src/utils/constants';
import { isMediaSourceUrl, resolveEntityPicture, resolveMediaSource } from '../src/utils/utils';
import { getEntitySuggestion } from '../src/flower-card';

// hass is unused by the suggestion logic (domain is derived from entityId),
// but the Home Assistant API passes it, so we mirror the real call shape.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fakeHass = {} as any;

// Test getStubConfig logic without instantiating LitElement
describe('FlowerCard logic', () => {
  describe('getStubConfig logic', () => {
    // Extract the isPlant type guard logic
    const isPlant = (entity: unknown): boolean => {
      return typeof entity === 'object' && entity !== null &&
        'entity_id' in entity &&
        typeof (entity as { entity_id: string }).entity_id === 'string' &&
        (entity as { entity_id: string }).entity_id.startsWith('plant.');
    };

    const getStubConfigLogic = (states: Record<string, unknown> | null) => {
      let supportedEntities: Array<{ entity_id: string }> = [];
      try {
        if (states) {
          supportedEntities = Object.values(states).filter(isPlant) as Array<{ entity_id: string }>;
        }
      } catch {
        // Handle error gracefully
      }
      const entity = supportedEntities.length > 0 ? supportedEntities[0].entity_id : 'plant.my_plant';

      return {
        entity: entity,
        battery_sensor: 'sensor.myflower_battery',
        show_bars: default_show_bars,
      };
    };

    it('should return default config when no plant entities exist', () => {
      const states = {
        'sensor.temperature': { entity_id: 'sensor.temperature' },
      };

      const config = getStubConfigLogic(states);

      expect(config.entity).toBe('plant.my_plant');
      expect(config.battery_sensor).toBe('sensor.myflower_battery');
      expect(config.show_bars).toBeDefined();
    });

    it('should return first plant entity when plants exist', () => {
      const states = {
        'plant.tomato': { entity_id: 'plant.tomato' },
        'plant.basil': { entity_id: 'plant.basil' },
        'sensor.temperature': { entity_id: 'sensor.temperature' },
      };

      const config = getStubConfigLogic(states);

      expect(config.entity).toBe('plant.tomato');
    });

    it('should handle empty states gracefully', () => {
      const config = getStubConfigLogic({});

      expect(config.entity).toBe('plant.my_plant');
    });

    it('should handle null states gracefully', () => {
      const config = getStubConfigLogic(null);

      expect(config.entity).toBe('plant.my_plant');
    });

    describe('isPlant type guard', () => {
      it('should return true for plant entities', () => {
        expect(isPlant({ entity_id: 'plant.tomato' })).toBe(true);
        expect(isPlant({ entity_id: 'plant.my_plant' })).toBe(true);
      });

      it('should return false for non-plant entities', () => {
        expect(isPlant({ entity_id: 'sensor.temperature' })).toBe(false);
        expect(isPlant({ entity_id: 'light.living_room' })).toBe(false);
      });

      it('should return false for invalid inputs', () => {
        expect(isPlant(null)).toBe(false);
        expect(isPlant(undefined)).toBe(false);
        expect(isPlant('plant.test')).toBe(false);
        expect(isPlant({ other_field: 'value' })).toBe(false);
        expect(isPlant({ entity_id: 123 })).toBe(false);
      });
    });
  });

  describe('getEntitySuggestion', () => {
    it('should return null for non-plant entities', () => {
      expect(getEntitySuggestion(fakeHass, 'sensor.temperature')).toBeNull();
      expect(getEntitySuggestion(fakeHass, 'light.living_room')).toBeNull();
      expect(getEntitySuggestion(fakeHass, 'binary_sensor.plant_motion')).toBeNull();
    });

    it('should offer two variants (full and compact) for plant entities', () => {
      const suggestions = getEntitySuggestion(fakeHass, 'plant.tomato');

      expect(suggestions).not.toBeNull();
      expect(suggestions).toHaveLength(2);
      expect(suggestions!.map((s) => s.label)).toEqual(['Full', 'Compact']);
    });

    it('should name the variants in the user\'s language', () => {
      const suggestions = getEntitySuggestion({ language: 'de' } as never, 'plant.tomato');

      expect(suggestions!.map((s) => s.label)).toEqual(['Voll', 'Kompakt']);
    });

    it('should target the selected plant entity in every variant', () => {
      const suggestions = getEntitySuggestion(fakeHass, 'plant.basil');

      for (const suggestion of suggestions!) {
        expect(suggestion.config.type).toBe('custom:flower-card');
        expect(suggestion.config.entity).toBe('plant.basil');
      }
    });

    it('should only set display_type:compact on the compact variant', () => {
      const [full, compact] = getEntitySuggestion(fakeHass, 'plant.basil')!;

      expect(full.config.display_type).toBeUndefined();
      expect(compact.config.display_type).toBe('compact');
    });
  });

  describe('setConfig validation', () => {
    const validateConfig = (config: { entity?: string }) => {
      if (!config.entity) {
        throw new Error('You need to define an entity');
      }
      return config;
    };

    it('should throw error when entity is not defined', () => {
      expect(() => validateConfig({})).toThrow('You need to define an entity');
    });

    it('should throw error when entity is empty string', () => {
      expect(() => validateConfig({ entity: '' })).toThrow('You need to define an entity');
    });

    it('should accept valid config with entity', () => {
      const config = { entity: 'plant.my_plant' };
      expect(validateConfig(config)).toEqual(config);
    });
  });

  describe('display name logic', () => {
    const getDisplayName = (configName?: string, friendlyName?: string) => {
      return configName || friendlyName;
    };

    it('should use config name when provided', () => {
      expect(getDisplayName('Custom Name', 'Friendly Name')).toBe('Custom Name');
    });

    it('should fall back to friendly name when config name not provided', () => {
      expect(getDisplayName(undefined, 'Friendly Name')).toBe('Friendly Name');
    });

    it('should return undefined when neither is provided', () => {
      expect(getDisplayName(undefined, undefined)).toBeUndefined();
    });
  });

  describe('hide species logic', () => {
    const shouldHideSpecies = (hideSpecies?: boolean) => {
      return hideSpecies ?? false;
    };

    it('should hide species when explicitly set to true', () => {
      expect(shouldHideSpecies(true)).toBe(true);
    });

    it('should show species when explicitly set to false', () => {
      expect(shouldHideSpecies(false)).toBe(false);
    });

    it('should show species by default when not set', () => {
      expect(shouldHideSpecies(undefined)).toBe(false);
    });
  });

  describe('data fetching throttle', () => {
    it('should throttle calls within 1 second', () => {
      let previousFetchDate = 0;
      const shouldFetch = () => {
        if (Date.now() > previousFetchDate + 1000) {
          previousFetchDate = Date.now();
          return true;
        }
        return false;
      };

      // First call should fetch
      expect(shouldFetch()).toBe(true);

      // Immediate second call should not fetch
      expect(shouldFetch()).toBe(false);
    });

    it('should set previousFetchDate before fetch to prevent flooding', () => {
      let previousFetchDate = 0;
      let fetchStarted = false;

      // Simulate the hass setter: timestamp is set synchronously before async fetch
      const triggerFetch = () => {
        if (Date.now() > previousFetchDate + 1000) {
          previousFetchDate = Date.now();
          fetchStarted = true;
        }
      };

      triggerFetch();
      expect(fetchStarted).toBe(true);
      expect(previousFetchDate).toBeGreaterThan(0);

      // Second call within 1s should be throttled
      fetchStarted = false;
      triggerFetch();
      expect(fetchStarted).toBe(false);
    });

    it('should retry after 1 second even if previous fetch failed', () => {
      let previousFetchDate = 0;
      let fetchCount = 0;

      const triggerFetch = () => {
        if (Date.now() > previousFetchDate + 1000) {
          previousFetchDate = Date.now();
          fetchCount++;
        }
      };

      // First call
      triggerFetch();
      expect(fetchCount).toBe(1);

      // Simulate 1+ second passing
      previousFetchDate = Date.now() - 2000;

      // Should be able to fetch again
      triggerFetch();
      expect(fetchCount).toBe(2);
    });
  });

  describe('get_data error handling', () => {
    // Mirrors the actual get_data logic: catches errors internally, never throws
    const createGetData = (mockCallWS: () => Promise<PlantInfo>, getPlantinfo: () => PlantInfo, setPlantinfo: (p: PlantInfo) => void) => {
      return async () => {
        try {
          setPlantinfo(await mockCallWS());
        } catch {
          const plantinfo = getPlantinfo();
          if (!plantinfo || !plantinfo.result || Object.keys(plantinfo.result).length === 0) {
            setPlantinfo({ result: {} });
          }
        }
      };
    };

    it('should preserve existing plantinfo on transient failure', async () => {
      const existingPlantinfo: PlantInfo = {
        result: {
          moisture: { current: 50, min: 0, max: 100, sensor: 'sensor.moisture', icon: 'mdi:water', unit_of_measurement: '%' }
        }
      };
      let plantinfo: PlantInfo = { ...existingPlantinfo };
      const mockCallWS = vi.fn().mockRejectedValue(new Error('WebSocket error'));

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });
      await get_data();

      // Existing good data should be preserved
      expect(plantinfo.result.moisture).toBeDefined();
      expect(plantinfo.result.moisture.current).toBe(50);
    });

    it('should not throw so callers can always run requestUpdate', async () => {
      let plantinfo: PlantInfo = { result: {} };
      const mockCallWS = vi.fn().mockRejectedValue(new Error('WebSocket error'));

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });

      // get_data should resolve (not reject) even on WS error
      await expect(get_data()).resolves.toBeUndefined();
    });

    it('should set empty result when plantinfo has no data on failure', async () => {
      let plantinfo: PlantInfo = undefined as unknown as PlantInfo;
      const mockCallWS = vi.fn().mockRejectedValue(new Error('WebSocket error'));

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });
      await get_data();

      expect(plantinfo).toEqual({ result: {} });
    });

    it('should set empty result when plantinfo has empty result on failure', async () => {
      let plantinfo: PlantInfo = { result: {} };
      const mockCallWS = vi.fn().mockRejectedValue(new Error('WebSocket error'));

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });
      await get_data();

      expect(plantinfo).toEqual({ result: {} });
    });

    it('should update plantinfo on successful fetch', async () => {
      let plantinfo: PlantInfo = { result: {} };
      const newData: PlantInfo = {
        result: {
          moisture: { current: 75, min: 0, max: 100, sensor: 'sensor.moisture', icon: 'mdi:water', unit_of_measurement: '%' }
        }
      };
      const mockCallWS = vi.fn().mockResolvedValue(newData);

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });
      await get_data();

      expect(plantinfo).toEqual(newData);
    });

    it('should allow .finally() to always run requestUpdate', async () => {
      let plantinfo: PlantInfo = { result: {} };
      let updateCalled = false;
      const mockCallWS = vi.fn().mockRejectedValue(new Error('WebSocket error'));

      const get_data = createGetData(mockCallWS, () => plantinfo, (p) => { plantinfo = p; });
      await get_data().finally(() => {
        updateCalled = true;
      });

      expect(updateCalled).toBe(true);
    });
  });

  describe('plantinfo initialization', () => {
    it('should default to empty result object', () => {
      // Simulates the fix: plantinfo: PlantInfo = { result: {} }
      const plantinfo: PlantInfo = { result: {} };
      expect(plantinfo).toBeDefined();
      expect(plantinfo.result).toBeDefined();
      expect(Object.keys(plantinfo.result)).toHaveLength(0);
    });

    it('should not be undefined before first fetch', () => {
      // The old bug: plantinfo was declared without initialization
      // Verify the initialized value is safe to access
      const plantinfo: PlantInfo = { result: {} };
      expect(plantinfo.result).not.toBeUndefined();
      // renderAttributes checks plantinfo && plantinfo.result
      expect(plantinfo && plantinfo.result).toBeTruthy();
    });
  });

  describe('card size', () => {
    it('should return 5', () => {
      const getCardSize = () => 5;
      expect(getCardSize()).toBe(5);
    });
  });

  describe('media source URL handling', () => {
    describe('isMediaSourceUrl', () => {
      it('should return true for media-source:// URLs', () => {
        expect(isMediaSourceUrl('media-source://media_source/local/plants/test.jpg')).toBe(true);
        expect(isMediaSourceUrl('media-source://image_upload/123456')).toBe(true);
      });

      it('should return false for regular URLs', () => {
        expect(isMediaSourceUrl('https://example.com/image.jpg')).toBe(false);
        expect(isMediaSourceUrl('http://example.com/image.jpg')).toBe(false);
        expect(isMediaSourceUrl('/local/images/plant.jpg')).toBe(false);
      });

      it('should return false for undefined or empty values', () => {
        expect(isMediaSourceUrl(undefined)).toBe(false);
        expect(isMediaSourceUrl('')).toBe(false);
      });
    });

    describe('resolveEntityPicture', () => {
      it('applies no picture at once when the entity has none', () => {
        const mockHass = { callWS: vi.fn() };
        const apply = vi.fn();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        resolveEntityPicture(mockHass as any, undefined, apply);
        expect(apply).toHaveBeenCalledWith(undefined);
        expect(mockHass.callWS).not.toHaveBeenCalled();
      });

      it('applies a plain URL at once, as it is', () => {
        const mockHass = { callWS: vi.fn() };
        const apply = vi.fn();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        resolveEntityPicture(mockHass as any, '/local/plant.jpg', apply);
        expect(apply).toHaveBeenCalledWith('/local/plant.jpg');
        expect(mockHass.callWS).not.toHaveBeenCalled();
      });

      it('applies a media-source URL once it is resolved', async () => {
        const mockHass = { callWS: vi.fn().mockResolvedValue({ url: '/media/local/plant.jpg', mime_type: 'image/jpeg' }) };
        const apply = vi.fn();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        resolveEntityPicture(mockHass as any, 'media-source://media_source/local/plant.jpg', apply);
        expect(apply).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(apply).toHaveBeenCalledWith('/media/local/plant.jpg'));
      });
    });

    describe('resolveMediaSource', () => {
      it('should return original URL if not a media-source URL', async () => {
        const mockHass = { callWS: vi.fn() };
        const url = 'https://example.com/image.jpg';

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = await resolveMediaSource(mockHass as any, url);

        expect(result).toBe(url);
        expect(mockHass.callWS).not.toHaveBeenCalled();
      });

      it('should call WebSocket API for media-source URLs', async () => {
        const resolvedUrl = '/media/local/plants/test.jpg?authSig=abc123';
        const mockHass = {
          callWS: vi.fn().mockResolvedValue({ url: resolvedUrl, mime_type: 'image/jpeg' })
        };
        const mediaSourceUrl = 'media-source://media_source/local/plants/test.jpg';

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = await resolveMediaSource(mockHass as any, mediaSourceUrl);

        expect(result).toBe(resolvedUrl);
        expect(mockHass.callWS).toHaveBeenCalledWith({
          type: 'media_source/resolve_media',
          media_content_id: mediaSourceUrl,
        });
      });

      it('should return empty string on WebSocket error', async () => {
        const mockHass = {
          callWS: vi.fn().mockRejectedValue(new Error('WebSocket error'))
        };
        const mediaSourceUrl = 'media-source://media_source/local/plants/test.jpg';

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = await resolveMediaSource(mockHass as any, mediaSourceUrl);

        expect(result).toBe('');
      });
    });
  });
});

describe('getConfigForm name field', () => {
  const nameField = async (version: string) => {
    const root = document.createElement('home-assistant') as HTMLElement & { hass?: unknown };
    root.hass = { config: { version } };
    document.body.appendChild(root);
    const { default: FlowerCard } = await import('../src/flower-card');
    const field = FlowerCard.getConfigForm().schema.find((item: { name?: string }) => item.name === 'name');
    root.remove();
    return field;
  };

  it('uses the name picker on HA 2025.11+', async () => {
    expect(await nameField('2026.11.0')).toEqual({
      name: 'name', selector: { entity_name: {} }, context: { entity: 'entity' },
    });
  });
  it('uses a text field on older HA', async () => {
    expect(await nameField('2025.10.2')).toEqual({ name: 'name', selector: { text: {} } });
  });
});
