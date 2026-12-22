import { fakeAsync, tick } from '@angular/core/testing';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { HomeAssistantCatalogWidget, HomeUiState } from '../models/home.model';
import { HomeApiService } from './home-api.service';
import { HomeFacadeService } from './home-facade.service';
import { HomeRealtimeService } from './home-realtime.service';

describe('HomeFacadeService', () => {
  let api: jasmine.SpyObj<HomeApiService>;
  let facade: HomeFacadeService;
  let state: HomeUiState;

  beforeEach(() => {
    api = jasmine.createSpyObj<HomeApiService>('HomeApiService', [
      'getLayout', 'getCatalog', 'getScenarios', 'getAutomations', 'getEvents',
    ]);
    api.getLayout.and.returnValue(of({
      rooms: [{id: 'room', name: 'Комната', icon: '', order: 0, hide: false}],
      widgets: [],
    }));
    api.getScenarios.and.returnValue(of([]));
    api.getAutomations.and.returnValue(of([]));
    api.getEvents.and.returnValue(of([]));
    const realtime = jasmine.createSpyObj<HomeRealtimeService>('realtime', ['connect'], {messages$: NEVER});
    facade = new HomeFacadeService(api, realtime);
    facade.uiState$.subscribe(value => state = value);
  });

  it('shows rooms while the catalog is pending and stops waiting on timeout', fakeAsync(() => {
    api.getCatalog.and.returnValue(NEVER);
    facade.load().subscribe();
    tick(100);
    expect(facade.getRoom('room')?.name).toBe('Комната');
    expect(state.loading).toBeFalse();
    expect(state.catalogLoading).toBeTrue();
    tick(20000);
    expect(state.catalogLoading).toBeFalse();
    expect(state.catalogError).toContain('Home Assistant');
  }));

  it('distinguishes a failed request from an empty catalog and retries only the catalog', fakeAsync(() => {
    api.getCatalog.and.returnValues(throwError(() => new Error('504')), of([]));
    facade.load().subscribe();
    tick(100);
    expect(state.catalogError).toContain('Home Assistant');
    facade.refreshCatalog();
    tick(100);
    expect(state.catalogError).toBeNull();
    expect(state.catalogLoading).toBeFalse();
    expect(api.getLayout).toHaveBeenCalledTimes(1);
    expect(api.getCatalog).toHaveBeenCalledTimes(2);
  }));

  it('coalesces simultaneous refreshes and ignores superseded requests', fakeAsync(() => {
    const previous = new Subject<HomeAssistantCatalogWidget[]>();
    api.getCatalog.and.returnValues(previous, of([]));
    facade.refreshCatalog();
    facade.refreshCatalog();
    tick(100);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
    facade.refreshCatalog();
    previous.error(new Error('504'));
    tick(100);
    expect(state.catalogError).toBeNull();
    expect(api.getCatalog).toHaveBeenCalledTimes(2);
  }));
});
