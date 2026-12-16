import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseFastestDrivingRoute, getFastestDrivingRoute, STORE_ROUTING_ADDRESS } from '../src/maps.mjs';

const directions = {
  status: 'OK',
  routes: [
    { legs: [{ distance: { value: 12_900 }, duration: { value: 1_200 }, duration_in_traffic: { value: 2_400 } }] },
    { legs: [{ distance: { value: 17_600 }, duration: { value: 1_500 }, duration_in_traffic: { value: 1_800 } }] },
  ],
};

test('seleciona a rota mais rápida pelo tempo de trânsito e arredonda km para baixo', () => {
  assert.deepEqual(chooseFastestDrivingRoute(directions), { distanceKm: 17, durationSeconds: 1800 });
});

test('usa duração normal se não houver duração de trânsito', () => {
  assert.deepEqual(chooseFastestDrivingRoute({
    status: 'OK',
    routes: [
      { legs: [{ distance: { value: 9_800 }, duration: { value: 900 } }] },
      { legs: [{ distance: { value: 5_900 }, duration: { value: 1_100 } }] },
    ],
  }), { distanceKm: 9, durationSeconds: 900 });
});

test('recusa resultados sem rota e status de API não OK', () => {
  assert.throws(() => chooseFastestDrivingRoute({ status: 'ZERO_RESULTS', routes: [] }), /Não foi encontrada uma rota/);
  assert.throws(() => chooseFastestDrivingRoute({ status: 'REQUEST_DENIED', routes: [] }), /serviço de rotas está indisponível/);
});

test('consulta proxy com origem, destino da loja e busca de alternativas de direção', async () => {
  let requestedUrl;
  const result = await getFastestDrivingRoute('Rua A, 123, Fortaleza, CE', {
    apiUrl: 'https://maps-proxy.example.test',
    browserKey: 'public-browser-key',
    fetchImpl: async (url) => {
      requestedUrl = new URL(url);
      return { ok: true, json: async () => directions };
    },
  });
  assert.equal(result.distanceKm, 17);
  assert.equal(requestedUrl.pathname, '/v1/maps/proxy/maps/api/directions/json');
  assert.equal(requestedUrl.searchParams.get('origin'), 'Rua A, 123, Fortaleza, CE');
  assert.equal(requestedUrl.searchParams.get('destination'), STORE_ROUTING_ADDRESS);
  assert.equal(requestedUrl.searchParams.get('mode'), 'driving');
  assert.equal(requestedUrl.searchParams.get('alternatives'), 'true');
  assert.equal(requestedUrl.searchParams.get('departure_time'), 'now');
});
