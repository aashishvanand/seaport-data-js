import { portToFeature, portsToGeoJSON } from '../src/geojson';
import { findNearbyPorts, getPortByLocode } from '../src/index';

describe('GeoJSON helpers', () => {
    test('portToFeature uses [lon, lat] order and the WPI number as id', async () => {
        const [port] = await getPortByLocode('SGKEP');
        const feature = portToFeature(port);
        expect(feature).toMatchObject({ type: 'Feature', id: port.wpi_number, geometry: { type: 'Point', coordinates: [port.longitude, port.latitude] } });
        expect(feature.properties).not.toHaveProperty('latitude');
        expect(feature.properties.name).toBe(port.name);
    });

    test('portsToGeoJSON preserves order, extra fields and property selection', async () => {
        const ports = await findNearbyPorts(1.29, 103.85, 20);
        const collection = portsToGeoJSON(ports);
        expect(collection.type).toBe('FeatureCollection');
        expect(collection.features.map(f => f.id)).toEqual(ports.map(p => p.wpi_number));
        expect(collection.features[0].properties.distance).toBe(ports[0].distance);
        const picked = portsToGeoJSON(ports, { properties: ['name', 'locode'] });
        expect(Object.keys(picked.features[0].properties).sort()).toEqual(['locode', 'name']);
        expect(JSON.parse(JSON.stringify(collection))).toEqual(collection);
    });

    test('rejects invalid input', async () => {
        const [port] = await getPortByLocode('SGKEP');
        expect(() => portToFeature({ ...port, latitude: Number.NaN })).toThrow(TypeError);
        expect(() => portsToGeoJSON('x' as never)).toThrow(TypeError);
    });
});
