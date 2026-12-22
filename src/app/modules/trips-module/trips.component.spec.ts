import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { GUIDES } from './guides';
import { TripsApiService } from './trips-api.service';
import { TripsComponent } from './trips.component';
import { dayLink, newTrip, Trip } from './trips.model';

describe('Trips', () => {
  let api: jasmine.SpyObj<TripsApiService>;
  let fixture: ComponentFixture<TripsComponent>;
  let component: TripsComponent;
  let navigate: jasmine.Spy;

  function start(city?: string, trips: Trip[] = []) {
    api = jasmine.createSpyObj('TripsApiService', ['list', 'save', 'remove']);
    api.list.and.returnValue(of(trips));
    api.save.and.callFake(trip => of({ ...trip, version: 42 }));
    api.remove.and.returnValue(of(undefined));
    TestBed.configureTestingModule({
      imports: [TripsComponent],
      providers: [
        provideRouter([]),
        { provide: TripsApiService, useValue: api },
        { provide: ToastService, useValue: jasmine.createSpyObj('Toast', ['success', 'error']) },
        { provide: ActivatedRoute, useValue: {
          snapshot: { paramMap: convertToParamMap({ city: city ?? null }), queryParamMap: convertToParamMap({}) },
        } },
      ],
    });
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture = TestBed.createComponent(TripsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('offers two mapped days, lodging and sources in every guide', () => {
    expect(new Set(GUIDES.map(g => g.id)).size).toBe(GUIDES.length);
    for (const guide of GUIDES) {
      expect(guide.source).toMatch(/^https:\/\//);
      expect(new Set(guide.entries.map(e => e.id)).size).toBe(guide.entries.length);
      expect(guide.entries.filter(e => e.kind === 'area').length).toBeGreaterThanOrEqual(2);
      const hotels = guide.entries.filter(e => e.kind === 'hotel');
      expect(hotels.length).toBeGreaterThanOrEqual(3);
      for (const hotel of hotels) expect(hotel.url).toMatch(/^https:\/\//);
      for (const day of [1, 2]) {
        const stops = guide.entries.filter(e => e.day === day);
        expect(stops.some(e => e.kind === 'food')).toBeTrue();
        expect(stops.filter(e => e.kind === 'sight').length).toBeGreaterThanOrEqual(3);
        const link = new URL(dayLink(guide, stops)!);
        expect(link.searchParams.get('origin')).toContain(stops[0].name);
        expect(link.searchParams.get('waypoints')!.split('|').length).toBe(stops.length - 2);
      }
    }
  });

  it('filters both collections and blocks a duplicate city', () => {
    start(undefined, [newTrip(GUIDES[0])]);
    component.query.set('  роССия ');
    expect(component.cities().length).toBe(2);
    component.mine.set(true);
    expect(component.cities().length).toBe(1);
    component.open('city');
    component.cityName = ' Казань ';
    component.submit();
    expect(api.save).not.toHaveBeenCalled();
    expect(component.error()).toContain('уже есть');
  });

  it('creates a personal city and opens it after saving', () => {
    start();
    component.open('city');
    component.cityName = ' Выборг ';
    component.submit();
    const trip = api.save.calls.first().args[0];
    expect(trip.name).toBe('Выборг');
    expect(trip.version).toBe(0);
    expect(navigate).toHaveBeenCalledWith(['/trips', trip.id]);
  });

  it('adds a full day without duplicates, orders saved days and removes a single stop', () => {
    start('kazan');
    const [first, second] = component.days;
    component.saveEntries(second.entries);
    component.saveEntries([first.entries[0]]);
    component.saveEntries(first.entries);
    expect(api.save.calls.mostRecent().args[0].version).toBe(42);
    expect(component.plan().map(g => g.title)).toEqual(['День 1', 'День 2']);
    expect(component.trip()!.saved.length).toBe(first.entries.length + second.entries.length);
    component.saveEntries([first.entries[0]]);
    expect(component.plan()[0].items).toEqual(first.entries.slice(1));
  });

  it('edits a personal place, preserves notes and passes the current version on deletion', () => {
    start('kazan');
    component.open('notes');
    component.notes = 'Билеты куплены';
    component.submit();
    component.open('place');
    component.place.name = 'Кафе';
    component.place.day = 3;
    component.submit();
    component.open('place', component.trip()!.places[0]);
    component.place.kind = 'food';
    component.submit();
    expect(component.trip()!.places.length).toBe(1);
    expect(component.plan()[0].items[0].kind).toBe('food');
    expect(component.trip()!.notes).toBe('Билеты куплены');
    component.open('delete');
    component.submit();
    expect(api.remove).toHaveBeenCalledWith(jasmine.objectContaining({ version: 42 }));
    expect(component.trip()!.version).toBe(0);
  });

  it('keeps unsaved notes on failure and blocks stale overwrites after a conflict', () => {
    start('kazan');
    component.open('notes');
    component.notes = 'Мой черновик';
    api.save.and.returnValue(throwError(() => ({ status: 500 })));
    component.submit();
    expect(component.notes).toBe('Мой черновик');
    expect(component.ready()).toBeTrue();
    expect(component.editor).toBe('notes');
    api.list.and.returnValue(of([{ ...newTrip(GUIDES[0]), notes: 'Свежие данные', version: 3 }]));
    api.save.and.returnValue(throwError(() => ({ status: 409 })));
    component.submit();
    component.submit();
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(component.trip()!.notes).toBe('Свежие данные');
    expect(component.conflict()).toBeTrue();
    spyOn(window, 'confirm').and.returnValue(false);
    expect(component.canDeactivate()).toBeFalse();
  });
});
