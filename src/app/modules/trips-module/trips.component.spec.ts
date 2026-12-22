import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { TripsApiService } from './trips-api.service';
import { TripsComponent } from './trips.component';
import { newPlace, newTrip, Trip } from './trips.model';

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

  const first: Trip = { ...newTrip(), name: 'Псков', id: 'one', startDate: '2024-02-01', version: 12 };
  const last: Trip = { ...first, id: 'two', startDate: '2025-03-01', notes: 'Гуляли по набережной' };
  const hotel = { ...newPlace('hotel'), id: 'inn', name: 'У реки', note: 'Тихий двор', rating: 5, wouldReturn: true };

  it('starts with an empty private journal and no suggested cities', () => {
    start();
    expect(component.visibleTrips()).toEqual([]);
    expect(fixture.nativeElement.querySelectorAll('.card').length).toBe(0);
    expect(fixture.nativeElement.textContent).toContain('Добавить поездку');
  });

  it('keeps multiple visits to the same city separate, latest first', () => {
    start(undefined, [first, last]);
    expect(component.visibleTrips()).toEqual([last, first]);
    component.open('trip');
    component.draftTrip.name = ' Псков ';
    component.draftTrip.startDate = '2026-03-03';
    component.submit();
    const trip = api.save.calls.first().args[0];
    expect(trip.id).not.toBe(first.id);
    expect(trip.version).toBe(0);
    expect(trip.places).toEqual([]);
    expect(trip.name).toBe('Псков');
    expect(navigate).toHaveBeenCalledWith(['/trips', trip.id]);
  });

  it('rejects reversed dates and accepts a day trip', () => {
    start();
    component.open('trip');
    Object.assign(component.draftTrip, { name: 'Рига', endDate: '2025-01-02' });
    component.submit();
    component.draftTrip.startDate = '2025-01-03';
    component.submit();
    expect(api.save).not.toHaveBeenCalled();
    component.draftTrip.startDate = '2025-01-02';
    component.submit();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('finds personal notes and filters places across different visits', () => {
    start(undefined, [{ ...first, places: [hotel] }, { ...last, places: [
      { ...hotel, rating: 2, wouldReturn: false, note: 'Шумно' },
      { ...hotel, id: 'cafe', kind: 'food', name: 'Кафе' },
    ] }]);
    component.query.set('НАБЕРЕЖНОЙ');
    expect(component.visibleTrips().map(t => t.id)).toEqual(['two']);
    component.query.set('у реки');
    component.category.set('hotel');
    component.favorites.set(true);
    expect(component.visiblePlaces().map(e => e.trip.id)).toEqual(['one']);
    component.resetFilters();
    expect(component.visiblePlaces().length).toBe(3);
  });

  it('saves and edits a review, and deletes only the selected place after confirmation', () => {
    start('one', [first, last]);
    component.open('place', component.trip());
    Object.assign(component.place, { ...hotel, id: '', address: 'Набережная, 5' });
    component.submit();
    const saved = component.trip()!.places[0];
    expect(saved.rating).toBe(5);
    expect(saved.wouldReturn).toBeTrue();
    component.open('place', component.trip(), saved);
    component.place.wouldReturn = false;
    component.submit();
    expect(component.trip()!.places[0].wouldReturn).toBeFalse();
    expect(api.save.calls.mostRecent().args[0].version).toBe(42);
    component.open('deletePlace', component.trip(), saved);
    component.submit();
    expect(component.trip()!.places).toEqual([]);
    expect(component.trips()).toContain(last);
  });

  it('preserves personal notes after a conflict without overwriting a newer trip', () => {
    start('one', [first]);
    component.open('trip', first);
    component.draftTrip.notes = 'Черновик';
    api.list.and.returnValue(of([{ ...first, version: 13, notes: 'Свежие данные' }]));
    api.save.and.returnValue(throwError(() => ({ status: 409 })));
    component.submit();
    component.submit();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(component.trip()!.notes).toBe('Свежие данные');
    expect(component.draftTrip.notes).toBe('Черновик');
    expect(component.conflict()).toBeTrue();
  });

  it('deletes only the selected trip with its current version', () => {
    start('two', [first, last]);
    component.open('deleteTrip', last);
    component.submit();
    expect(api.remove).toHaveBeenCalledOnceWith(last);
    expect(navigate).toHaveBeenCalledWith(['/trips'], { replaceUrl: true });
  });
});
