export const STORE_ROUTING_ADDRESS = 'Av. Bernardo Manuel 10371, loja B, Fortaleza, CE';

export function chooseFastestDrivingRoute(response) {
  if (response?.status !== 'OK') {
    if (response?.status === 'ZERO_RESULTS') throw new Error('Não foi encontrada uma rota para esse endereço. Confira o endereço ou use sua localização.');
    throw new Error('O serviço de rotas está indisponível no momento. Tente novamente ou use outro endereço.');
  }

  const candidates = (Array.isArray(response.routes) ? response.routes : []).map((route) => {
    const legs = Array.isArray(route?.legs) ? route.legs : [];
    if (!legs.length) return null;

    const metrics = legs.map((leg) => {
      const distance = Number(leg?.distance?.value);
      const duration = Number(leg?.duration_in_traffic?.value ?? leg?.duration?.value);
      if (!Number.isFinite(distance) || distance < 0 || !Number.isFinite(duration) || duration < 0) return null;
      return { distance, duration };
    });
    if (metrics.some((metric) => metric === null)) return null;

    return {
      distanceMeters: metrics.reduce((sum, metric) => sum + metric.distance, 0),
      durationSeconds: metrics.reduce((sum, metric) => sum + metric.duration, 0),
    };
  }).filter(Boolean);

  if (!candidates.length) throw new Error('Não foi encontrada uma rota válida. Confira o endereço ou use sua localização.');
  candidates.sort((a, b) => a.durationSeconds - b.durationSeconds);
  const fastest = candidates[0];
  return {
    distanceKm: Math.floor(fastest.distanceMeters / 1000),
    durationSeconds: fastest.durationSeconds,
  };
}

export async function getFastestDrivingRoute(origin, { apiUrl, browserKey, fetchImpl = globalThis.fetch } = {}) {
  if (!String(apiUrl || '').trim() || !String(browserKey || '').trim()) {
    throw new Error('O cálculo de rota não está disponível neste endereço. Confira o endereço ou use sua localização.');
  }
  if (typeof fetchImpl !== 'function') throw new Error('Não foi possível conectar ao serviço de rotas.');

  const base = String(apiUrl).replace(/\/+$/, '');
  const url = new URL(`${base}/v1/maps/proxy/maps/api/directions/json`);
  url.searchParams.set('origin', String(origin || '').trim());
  url.searchParams.set('destination', STORE_ROUTING_ADDRESS);
  url.searchParams.set('mode', 'driving');
  url.searchParams.set('alternatives', 'true');
  url.searchParams.set('departure_time', 'now');
  url.searchParams.set('key', String(browserKey));

  let response;
  try {
    response = await fetchImpl(url.toString());
  } catch {
    throw new Error('Não foi possível conectar ao serviço de rotas. Tente novamente.');
  }
  if (!response?.ok) throw new Error('O serviço de rotas está indisponível no momento. Tente novamente.');

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('A resposta do serviço de rotas não pôde ser lida. Tente novamente.');
  }
  return chooseFastestDrivingRoute(payload);
}
