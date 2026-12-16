export const STORE_COORDINATES = Object.freeze({ latitude: -3.8168, longitude: -38.5542 });
const EARTH_RADIUS_KM = 6371;
const URBAN_ROUTE_CORRECTION = 1.25;

export function estimateRoadDistanceKm(origin, destination = STORE_COORDINATES) {
  const latitude1 = Number(origin?.latitude);
  const longitude1 = Number(origin?.longitude);
  const latitude2 = Number(destination?.latitude);
  const longitude2 = Number(destination?.longitude);
  const coordinates = [latitude1, longitude1, latitude2, longitude2];
  if (!coordinates.every(Number.isFinite)
    || Math.abs(latitude1) > 90 || Math.abs(latitude2) > 90
    || Math.abs(longitude1) > 180 || Math.abs(longitude2) > 180) {
    throw new TypeError('Coordenadas GPS inválidas.');
  }

  const toRadians = (degrees) => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(latitude2 - latitude1);
  const longitudeDelta = toRadians(longitude2 - longitude1);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(toRadians(latitude1)) * Math.cos(toRadians(latitude2))
    * Math.sin(longitudeDelta / 2) ** 2;
  const directDistanceKm = 2 * EARTH_RADIUS_KM
    * Math.atan2(Math.sqrt(haversine), Math.sqrt(Math.max(0, 1 - haversine)));
  return Math.floor(directDistanceKm * URBAN_ROUTE_CORRECTION);
}

export function billableKilometers(distanceKm) {
  const distance = Number(distanceKm);
  if (!Number.isFinite(distance) || distance < 0) throw new TypeError('Informe uma distância válida em quilômetros.');
  return Math.floor(distance);
}

export function calculateDistanceFreight(distanceKm) {
  const km = billableKilometers(distanceKm);
  const rate = km <= 20 ? 0.5 : 1;
  const amount = Math.round(km * rate * 100) / 100;
  return {
    distanceKm: km,
    rate,
    amount,
    description: `${km} km inteiros × ${rate === 0.5 ? 'R$ 0,50' : 'R$ 1,00'}/km: ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount)} (somente ida)`,
  };
}
