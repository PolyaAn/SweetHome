import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';
import { Trip } from './trips.model';

@Injectable({ providedIn: 'root' })
export class TripsApiService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiHost + '/api/Trips';

  list() {
    return this.http.get<Trip[]>(this.url);
  }

  save(trip: Trip) {
    return this.http.put<Trip>(this.url + '/' + encodeURIComponent(trip.id), trip);
  }

  remove(trip: Trip) {
    return this.http.delete<void>(this.url + '/' + encodeURIComponent(trip.id), {
      params: { version: trip.version },
    });
  }
}
