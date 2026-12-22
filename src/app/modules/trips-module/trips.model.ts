export const KINDS = { hotel: 'Отель', sight: 'Что посмотреть', food: 'Где поесть', area: 'Район' };

export interface Place {
  id: string;
  kind: keyof typeof KINDS;
  name: string;
  note: string;
  day: number;
}

export interface GuideEntry extends Place {
  time?: string;
  url?: string;
}

export interface City {
  id: string;
  name: string;
  country: string;
}

export interface Guide extends City {
  tagline: string;
  tip: string;
  source: string;
  entries: GuideEntry[];
}

export interface Trip extends City {
  version: number;
  notes: string;
  saved: string[];
  places: Place[];
}

export function newTrip({ id, name, country }: City): Trip {
  return { id, name, country, version: 0, notes: '', saved: [], places: [] };
}

export function normalize(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');
}

export function mapLink(city: City, place: Place) {
  const name = [city.country, city.name, place.name].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(name);
}

// Mobile Maps accepts at most three intermediate stops. Never drop a stop silently.
export function dayLink(city: City, items: Place[]) {
  if (items.length < 2 || items.length > 5 || !items[0].day) return null;
  const stops = items.map(item => [item.name, city.name, city.country].filter(Boolean).join(', '));
  const query = new URLSearchParams({ api: '1', origin: stops[0], destination: stops[stops.length - 1] });
  if (stops.length > 2) query.set('waypoints', stops.slice(1, -1).join('|'));
  const url = 'https://www.google.com/maps/dir/?' + query;
  return url.length <= 2048 ? url : null;
}

export function groupPlan(guide: Guide | undefined, trip: Trip) {
  const items = (guide?.entries ?? []).filter(e => trip.saved.includes(e.id)).concat(trip.places);
  const days = [...new Set(items.map(item => item.day))].sort((a, b) => a - b);
  return days.map(day => ({
    title: day ? 'День ' + day : 'Без даты',
    items: items.filter(item => item.day === day),
  }));
}
