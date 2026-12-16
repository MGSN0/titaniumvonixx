import test from 'node:test';
import assert from 'node:assert/strict';
import { billableKilometers, calculateDistanceFreight, estimateRoadDistanceKm, STORE_COORDINATES } from '../src/delivery.mjs';

test('Math.floor determina km faturáveis para distâncias fracionárias', () => {
  assert.equal(billableKilometers('20.99'), 20);
  assert.equal(billableKilometers('21.01'), 21);
});

test('frete estima km rodoviários com Haversine e fator urbano 1,25, arredondando para baixo', () => {
  assert.equal(estimateRoadDistanceKm(STORE_COORDINATES), 0);
  assert.equal(estimateRoadDistanceKm({ latitude: 0, longitude: 1 }, { latitude: 0, longitude: 0 }), 138);
  assert.equal(estimateRoadDistanceKm({ latitude: 0, longitude: 1 }, { latitude: 0, longitude: 0 }), estimateRoadDistanceKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 1 }));
});

test('coordenadas GPS inválidas são rejeitadas', () => {
  assert.throws(() => estimateRoadDistanceKm({ latitude: 91, longitude: 0 }), /Coordenadas GPS inválidas/);
  assert.throws(() => estimateRoadDistanceKm({ latitude: Number.NaN, longitude: 0 }), /Coordenadas GPS inválidas/);
});

test('faixa até 20 km cobra cinquenta centavos por km inteiro', () => {
  assert.equal(calculateDistanceFreight(20.9).amount, 10);
  assert.equal(calculateDistanceFreight(20.9).rate, 0.5);
});

test('acima de 20 km cobra um real por km inteiro e somente ida', () => {
  const freight = calculateDistanceFreight(21.99);
  assert.equal(freight.distanceKm, 21);
  assert.equal(freight.amount, 21);
  assert.match(freight.description, /somente ida/);
});

test('distância inválida não gera tarifa', () => {
  assert.throws(() => billableKilometers('-0.1'), /distância válida/);
});
