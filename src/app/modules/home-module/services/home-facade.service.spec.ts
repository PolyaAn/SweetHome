import { CommonModule } from '@angular/common';
import { Component } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { SharedService } from '../../../shared/services/shared.service';
import { AllWidgetsPageComponent } from '../components/all-widgets-page/all-widgets-page.component';
import { CatalogAddPageComponent } from '../components/catalog-add-page/catalog-add-page.component';
import { HomePageComponent } from '../components/home-page/home-page.component';
import { HomeAssistantCatalogWidget, HomeRealtimeMessage, HomeUiState, ScenarioRun, SmartHomeLayout, WidgetVm } from '../models/home.model';
import { HomeApiService } from './home-api.service';
import { HomeFacadeService } from './home-facade.service';
import { HomeRealtimeService } from './home-realtime.service';

@Component({template: '<router-outlet></router-outlet>'})
class HomeTestHost {}

describe('HomeFacadeService', () => {
  let api: jasmine.SpyObj<HomeApiService>;
  let facade: HomeFacadeService;
  let state: HomeUiState;
  let messages: Subject<HomeRealtimeMessage>;

  beforeEach(() => {
    api = jasmine.createSpyObj<HomeApiService>('HomeApiService', [
      'getRuns', 'startScenario', 'stopRun', 'getLayout', 'getCatalog', 'getScenarios', 'getAutomations', 'getEvents', 'saveLayout', 'executeAction',
    ]);
    api.getLayout.and.returnValue(of({
      rooms: [{id: 'room', name: 'Комната', icon: '', order: 0, hide: false}],
      widgets: [],
    }));
    api.getScenarios.and.returnValue(of([]));
    api.getAutomations.and.returnValue(of([]));
    api.getEvents.and.returnValue(of([]));
    messages = new Subject<HomeRealtimeMessage>();
    const realtime = jasmine.createSpyObj<HomeRealtimeService>('realtime', ['connect'], {messages$: messages});
    facade = new HomeFacadeService(api, realtime);
    facade.uiState$.subscribe(value => state = value);
  });

  const run: ScenarioRun = {
    id: 'run', scenarioId: 'film', name: 'Кино', startedAt: '2026-01-01T10:00:00Z', status: 'running', steps: [],
  };

  it('keeps the live result when the history and launch responses arrive late', fakeAsync(() => {
    const history = new Subject<ScenarioRun[]>();
    const launch = new Subject<ScenarioRun>();
    api.getRuns.and.returnValue(history);
    api.startScenario.and.returnValue(launch);
    api.getCatalog.and.returnValue(of([]));
    let runs: ScenarioRun[] = [];
    facade.runs$.subscribe(value => runs = value);
    facade.refreshRuns();
    facade.quickRun('film');
    messages.next({type: 'SCENARIO_FINISHED', occurredAt: '', payload: {...run, status: 'completed'}});
    launch.next(run);
    launch.complete();
    history.next([run, {...run, id: 'old', status: 'completed'}]);
    history.complete();
    tick(3500);
    expect(runs.map(r => r.status)).toEqual(['completed', 'completed']);
    expect(api.getRuns).toHaveBeenCalledTimes(1);
    expect(state.saving).toBeFalse();
    facade.ngOnDestroy();
  }));

  it('recovers progress without the socket and stops polling after cancellation', fakeAsync(() => {
    api.startScenario.and.returnValue(of(run));
    api.stopRun.and.returnValue(of(undefined));
    api.getRuns.and.returnValues(of([run]), of([{...run, status: 'cancelled'}]));
    facade.quickRun('film');
    tick(3100);
    expect(api.getRuns).toHaveBeenCalledTimes(1);
    facade.quickRun('film', run.id);
    expect(api.stopRun).toHaveBeenCalledWith(run.id);
    tick(7000);
    expect(api.getRuns).toHaveBeenCalledTimes(2);
    expect(api.startScenario).toHaveBeenCalledTimes(1);
    facade.ngOnDestroy();
  }));

  const sensor: HomeAssistantCatalogWidget = {
    id: 'sensor.test', type: 'sensor', name: 'Температура', state: '18', displayType: 'value',
    icon: 'power', unit: null, source: 'homeAssistant', lastChanged: '', lastUpdated: '2026-01-01T00:00:00Z',
    attributes: {}, capabilities: [], controls: [],
  };

  it('applies live changes and removals without reloading lists or treating acknowledgments as states', fakeAsync(() => {
    let catalog: HomeAssistantCatalogWidget[] = [];
    facade.catalog$.subscribe(items => catalog = items);
    api.getCatalog.and.returnValue(of([sensor]));
    api.executeAction.and.returnValue(of(undefined));
    facade.load().subscribe();
    messages.next({type: 'HA_CONNECTION', occurredAt: '', payload: {connected: true}});
    tick(100);
    const widget = {...sensor, state: '20', lastUpdated: '2026-01-01T00:01:00Z'};
    messages.next({type: 'SENSOR_VALUE_CHANGED', occurredAt: '', payload: {entityId: sensor.id, widget}});
    messages.next({type: 'SENSOR_VALUE_CHANGED', occurredAt: '', payload: {entityId: sensor.id, widget: sensor}});
    facade.executeWidgetAction({entityId: 'switch.test'} as WidgetVm, 'turnOn').subscribe();
    messages.next({type: 'COMMAND_ACCEPTED', occurredAt: '', payload: {id: 'evt', type: 'COMMAND_ACCEPTED'}});
    tick(100);
    expect(catalog[0].state).toBe('20');
    messages.next({type: 'SENSOR_VALUE_CHANGED', occurredAt: '', payload: {entityId: sensor.id, widget: null}});
    expect(catalog).toEqual([]);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
    expect(api.getLayout).toHaveBeenCalledTimes(1);
    expect(api.getScenarios).toHaveBeenCalledTimes(1);
    expect(api.getAutomations).toHaveBeenCalledTimes(1);
    expect(api.getEvents).toHaveBeenCalledTimes(1);
  }));

  it('uses REST after a command when disconnected, without fetching the other lists', fakeAsync(() => {
    api.getCatalog.and.returnValue(of([sensor]));
    api.executeAction.and.returnValue(of(undefined));
    messages.next({type: 'HA_CONNECTION', occurredAt: '', payload: {connected: false}});
    expect(state.realtimeConnected).toBeFalse();
    facade.executeWidgetAction({entityId: 'switch.test'} as WidgetVm, 'turnOn').subscribe();
    tick(100);
    expect(api.getCatalog).toHaveBeenCalledTimes(1);
    expect(api.getLayout).not.toHaveBeenCalled();
  }));

  it('keeps changes received during snapshot fetch and refreshes the catalog on reconnect', fakeAsync(() => {
    const pending = new Subject<HomeAssistantCatalogWidget[]>();
    api.getCatalog.and.returnValues(pending, of([sensor]));
    let catalog: HomeAssistantCatalogWidget[] = [];
    facade.catalog$.subscribe(items => catalog = items);
    facade.refreshCatalog();
    tick(100);
    messages.next({type: 'SENSOR_VALUE_CHANGED', occurredAt: '', payload: {
      entityId: sensor.id, widget: {...sensor, state: '23', lastUpdated: '2026-01-01T00:02:00Z'},
    }});
    pending.next([sensor]);
    pending.complete();
    expect(catalog[0].state).toBe('23');
    messages.next({type: 'HA_CONNECTION', occurredAt: '', payload: {connected: true}});
    tick(100);
    expect(api.getCatalog).toHaveBeenCalledTimes(2);
    expect(api.getLayout).not.toHaveBeenCalled();
  }));

  it('opens the live catalog for an empty profile and saves only the selected device', fakeAsync(() => {
    let layout: SmartHomeLayout = {rooms: [], widgets: []};
    api.getLayout.and.callFake(() => of(layout));
    api.saveLayout.and.callFake(value => {
      layout = value;
      return of(undefined);
    });
    const device: HomeAssistantCatalogWidget = {
      id: 'switch.test', type: 'switch', name: 'Розетка', state: 'off', displayType: 'toggle',
      icon: 'power', unit: null, source: 'homeAssistant', lastChanged: '', lastUpdated: '',
      attributes: {}, capabilities: [], controls: [],
    };
    api.getCatalog.and.returnValue(of([device, {...device, id: 'binary_sensor.test', type: 'binary_sensor', name: 'Дверь'}]));
    TestBed.configureTestingModule({
      declarations: [HomeTestHost, HomePageComponent, CatalogAddPageComponent, AllWidgetsPageComponent],
      imports: [CommonModule, MatIconModule, RouterTestingModule.withRoutes([
        {path: 'home', component: HomePageComponent},
        {path: 'home/devices/add', component: CatalogAddPageComponent, data: {kind: 'device'}},
        {path: 'home/devices', component: AllWidgetsPageComponent, data: {kind: 'device'}},
      ])],
      providers: [
        {provide: HomeFacadeService, useValue: facade},
        {provide: SharedService, useValue: {setHomeWidgetCount: () => {}}},
      ],
    });
    const fixture = TestBed.createComponent(HomeTestHost);
    const page: HTMLElement = fixture.nativeElement;
    const router = TestBed.inject(Router);
    fixture.detectChanges();
    router.navigateByUrl('/home');
    facade.load().subscribe();
    tick(100);
    fixture.detectChanges();
    expect(page.textContent).toContain('Home Assistant подключён');
    expect(page.textContent).toContain('1 датчик в каталоге');
    expect(page.querySelector('a[href="/home/sensors/add"]')).not.toBeNull();
    expect(api.saveLayout).not.toHaveBeenCalled();
    page.querySelector<HTMLAnchorElement>('a[href="/home/devices/add"]')!.click();
    tick();
    fixture.detectChanges();
    expect(page.textContent).toContain('Розетка');
    expect(page.textContent).not.toContain('Дверь');
    page.querySelector<HTMLButtonElement>('button[aria-label="Добавить Розетка"]')!.click();
    tick(100);
    fixture.detectChanges();
    expect(layout.widgets.map(item => item.entityId)).toEqual(['switch.test']);
    expect(layout.widgets[0].roomId).toBeNull();
    expect(router.url).toBe('/home/devices');
    expect(page.textContent).toContain('Розетка');
    router.navigateByUrl('/home');
    tick();
    fixture.detectChanges();
    expect(page.querySelector('a[href="/home/devices"]')).not.toBeNull();
    expect(page.querySelector('a[href="/home/sensors/add"]')).not.toBeNull();
  }));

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
