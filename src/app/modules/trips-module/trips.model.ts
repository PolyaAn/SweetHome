export const KINDS = {
  hotel: 'Жильё', sight: 'Что посмотреть', food: 'Где поесть', area: 'Район', other: 'Другое',
};

export interface Place {
  id: string;
  kind: keyof typeof KINDS;
  name: string;
  note: string;
  day: number;
  address: string | null;
  rating: number | null;
  wouldReturn: boolean | null;
}

export interface Trip {
  id: string;
  name: string;
  country: string;
  startDate: string | null;
  endDate: string | null;
  version: number;
  notes: string;
  saved: string[];
  places: Place[];
}

export function newTrip(): Trip {
  return { id: '', name: '', country: '', startDate: null, endDate: null,
    version: 0, notes: '', saved: [], places: [] };
}

export function newPlace(kind: Place['kind']): Place {
  return { id: '', kind, name: '', note: '', day: 0, address: '', rating: null, wouldReturn: null };
}

export function normalize(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase().replace(/ё/g, 'е');
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

export function dates(trip: Trip) {
  if (!trip.startDate) return 'Без даты';
  const start = dateFormat.format(new Date(trip.startDate));
  return trip.endDate && trip.startDate !== trip.endDate
    ? start + ' — ' + dateFormat.format(new Date(trip.endDate)) : start;
}

export function mapLink(trip: Trip, place: Place) {
  const name = [trip.country, trip.name, place.address || place.name].filter(Boolean).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(name);
}
