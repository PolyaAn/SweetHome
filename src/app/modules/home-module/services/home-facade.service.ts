import { Injectable, OnDestroy } from '@angular/core';
import { Subscription } from 'rxjs';
import { BehaviorSubject, catchError, combineLatest, EMPTY, finalize, map, Observable, of, Subject, switchMap, tap, timeout, timer } from 'rxjs';
import {
  HomeAssistantCatalogWidget,
  HomeDashboardVm,
  HomeRealtimeMessage,
  HomeUiState,
  RoomVm,
  SmartHomeAutomation,
  SmartHomeEvent,
  SmartHomeLayout,
  SmartHomeRoom,
  SmartHomeScenario,
  ScenarioRun,
  SmartHomeWidget,
  WidgetVm,
} from '../models/home.model';
import { countText, DEVICE_FORMS, SENSOR_FORMS } from '../utils/home-declension';
import { isActiveWidgetState } from '../utils/home-widget-controls';
import { HomeApiService } from './home-api.service';
import { HomeRealtimeService } from './home-realtime.service';

const EMPTY_LAYOUT: SmartHomeLayout = {
  rooms: [],
  widgets: [],
};
const ERROR_VISIBLE_TIMEOUT_MS = 40000;

@Injectable()
export class HomeFacadeService implements OnDestroy {
  private readonly runsSubject = new BehaviorSubject<ScenarioRun[]>([]);
  readonly runs$ = this.runsSubject.asObservable();
  private runsRequest?: Subscription;
  private destroyed = false;
  private poll?: Subscription;
  private watchingRuns = false;
  private readonly layoutSubject = new BehaviorSubject<SmartHomeLayout>(EMPTY_LAYOUT);
  private readonly catalogSubject = new BehaviorSubject<HomeAssistantCatalogWidget[]>([]);
  private readonly pendingChanges = new Map<string, HomeAssistantCatalogWidget | null>();
  private readonly catalogRefresh = new Subject<void>();
  private readonly scenariosSubject = new BehaviorSubject<SmartHomeScenario[]>([]);
  private readonly automationsSubject = new BehaviorSubject<SmartHomeAutomation[]>([]);
  private readonly eventsSubject = new BehaviorSubject<SmartHomeEvent[]>([]);
  private readonly uiStateSubject = new BehaviorSubject<HomeUiState>({
    loading: false,
    catalogLoading: false,
    catalogError: null,
    saving: false,
    error: null,
  });
  private errorClearTimer: ReturnType<typeof setTimeout> | null = null;

  readonly layout$ = this.layoutSubject.asObservable();
  readonly catalog$ = this.catalogSubject.asObservable();
  readonly scenarios$ = this.scenariosSubject.asObservable();
  readonly automations$ = this.automationsSubject.asObservable();
  readonly events$ = this.eventsSubject.asObservable();
  readonly uiState$ = this.uiStateSubject.asObservable();

  readonly dashboard$: Observable<HomeDashboardVm> = combineLatest([
    this.layout$,
    this.catalog$,
    this.scenarios$,
    this.automations$,
    this.events$,
  ]).pipe(
    map(([layout, catalog, scenarios, automations, events]) => this.buildDashboard(layout, catalog, scenarios, automations, events)),
  );

  constructor(
    private api: HomeApiService,
    private realtime: HomeRealtimeService,
  ) {
    // Replay deltas that arrive while a REST snapshot is in flight.
    this.catalogRefresh.pipe(
      switchMap(() => timer(80).pipe(
        switchMap(() => this.api.getCatalog()),
        timeout(20000),
        catchError(() => of(null)),
      )),
    ).subscribe((catalog) => {
      if (catalog) {
        const items = new Map(catalog.map(item => [item.id, item]));
        for (const [id, widget] of this.pendingChanges) {
          if (!widget) {
            items.delete(id);
          } else if (this.isCurrent(items.get(id), widget)) {
            items.set(id, widget);
          }
        }
        this.catalogSubject.next([...items.values()]);
      }
      this.pendingChanges.clear();
      this.patchState({
        catalogLoading: false,
        catalogError: catalog === null ? 'Не удалось получить данные из Home Assistant' : null,
      });
    });

    this.realtime.messages$.subscribe(message => this.onMessage(message));
    this.realtime.connect();
  }

  private onMessage(message: HomeRealtimeMessage): void {
    if (message.type === 'SCENARIOS_CHANGED') {
      this.refreshScenarios();
      return;
    }
    if (['SCENARIO_STARTED', 'SCENARIO_PROGRESS', 'SCENARIO_FINISHED'].includes(message.type)) {
      const run = message.payload as unknown as ScenarioRun;
      if (run?.id && Array.isArray(run.steps)) this.recordRun(run);
      if (message.type === 'SCENARIO_FINISHED' && !this.uiStateSubject.value.realtimeConnected) this.refreshCatalog();
      return;
    }
    if (message.type === 'HA_CONNECTION') {
      if (this.watchingRuns) this.refreshRuns();
      const connected = (message.payload as {connected?: boolean})?.connected === true;
      this.patchState({realtimeConnected: connected});
      if (connected) this.refreshCatalog();
      return;
    }
    if (message.type === 'DEVICE_STATE_CHANGED' || message.type === 'SENSOR_VALUE_CHANGED') {
      const change = message.payload as {entityId?: string; widget?: HomeAssistantCatalogWidget | null};
      if (!change?.entityId || change.widget === undefined) {
        this.refreshCatalog(); // Older API sends journal entries without widget state.
        return;
      }
      const {entityId, widget} = change;
      const catalog = this.catalogSubject.value;
      const index = catalog.findIndex(item => item.id === entityId);
      if (widget && (widget.id !== entityId || !this.isCurrent(catalog[index], widget))) return;
      if (this.uiStateSubject.value.catalogLoading) this.pendingChanges.set(entityId, widget);
      const next = [...catalog];
      if (widget) next[index < 0 ? next.length : index] = widget;
      else if (index >= 0) next.splice(index, 1);
      else return;
      this.catalogSubject.next(next);
      return;
    }

    const event = message.payload as SmartHomeEvent | null;
    if (event?.id && event.type) {
      this.eventsSubject.next([event, ...this.eventsSubject.value.filter(item => item.id !== event.id)].slice(0, 100));
    }
    if (message.type === 'ROOM_UPDATED') {
      this.api.getLayout().pipe(catchError(() => EMPTY)).subscribe(layout => this.layoutSubject.next(this.normalizeLayout(layout)));
    } else if (message.type === 'NEW_EVENT' && event?.payload?.['automationId']) {
      this.api.getAutomations().pipe(catchError(() => EMPTY)).subscribe(items => this.automationsSubject.next(items));
    } else if (!this.uiStateSubject.value.realtimeConnected && (message.type === 'COMMAND_ACCEPTED' || message.type === 'NEW_EVENT')) {
      this.refreshCatalog();
    }
  }

  quickRun(id: string, activeId?: string): void {
    if (this.uiStateSubject.value.saving) return;
    const request: Observable<void> = activeId
      ? this.api.stopRun(activeId).pipe(tap(() => this.refreshRuns()))
      : this.api.startScenario(id).pipe(tap(run => this.trackStart(run)), map(() => undefined));
    this.patchState({saving: true, error: null});
    request.pipe(finalize(() => this.patchState({saving: false}))).subscribe({
      error: () => {
        this.patchState({error: 'Не удалось выполнить запрос. Проверьте историю сценариев.'});
        this.refreshRuns();
      },
    });
  }

  refreshScenarios(): void {
    this.api.getScenarios().subscribe({
      next: items => this.scenariosSubject.next(items),
      error: () => this.patchState({error: 'Не удалось обновить сценарии'}),
    });
  }

  refreshRuns(): void {
    this.watchingRuns = true;
    if (this.destroyed || this.runsRequest && !this.runsRequest.closed) return;
    const before = new Set(this.runsSubject.value);
    this.runsRequest = this.api.getRuns().pipe(timeout(15000)).subscribe({
      next: runs => {
        // Preserve only socket updates that arrived while this snapshot was in flight.
        const updates = this.runsSubject.value.filter(run => !before.has(run));
        this.setRuns([...updates, ...runs.filter(run => !updates.some(update => update.id === run.id))]);
      },
      error: () => this.patchState({error: 'Не удалось получить историю запусков'}),
    });
  }

  private setRuns(runs: ScenarioRun[]): void {
    if (this.destroyed) return;
    runs.sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running')
      || Date.parse(b.startedAt) - Date.parse(a.startedAt));
    this.runsSubject.next(runs.slice(0, 50));
    if (runs.some(run => run.status === 'running')) {
      this.poll ??= timer(3000, 3000).subscribe(() => this.refreshRuns());
    } else {
      this.poll?.unsubscribe();
      this.poll = undefined;
    }
  }

  private recordRun(run: ScenarioRun): void {
    const current = this.runsSubject.value.find(item => item.id === run.id);
    if (current && current.status !== 'running') return;
    this.setRuns([run, ...this.runsSubject.value.filter(item => item.id !== run.id)]);
  }

  trackStart(run: ScenarioRun): void {
    // A very short run can finish on the socket before its HTTP response.
    if (!this.runsSubject.value.some(item => item.id === run.id)) this.recordRun(run);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.runsRequest?.unsubscribe();
    this.poll?.unsubscribe();
    this.clearErrorTimer();
  }

  private isCurrent(previous: HomeAssistantCatalogWidget | undefined, next: HomeAssistantCatalogWidget): boolean {
    return !previous || !(Date.parse(previous.lastUpdated) > Date.parse(next.lastUpdated));
  }

  refreshCatalog(): void {
    this.pendingChanges.clear();
    this.patchState({catalogLoading: true, catalogError: null});
    this.catalogRefresh.next();
  }

  load(): Observable<SmartHomeLayout> {
    this.patchState({loading: true, error: null});
    this.refreshCatalog();

    return combineLatest([
      this.api.getLayout(),
      this.api.getScenarios().pipe(catchError(() => {
        this.patchState({error: 'Не удалось загрузить сценарии'});
        return of(this.scenariosSubject.value);
      })),
      this.api.getAutomations().pipe(catchError(() => of([]))),
      this.api.getEvents().pipe(catchError(() => of([]))),
    ]).pipe(
      tap(([layout, scenarios, automations, events]) => {
        this.layoutSubject.next(this.normalizeLayout(layout));
        this.scenariosSubject.next(scenarios);
        if (scenarios.some(item => item.pinned)) this.refreshRuns();
        this.automationsSubject.next(automations);
        this.eventsSubject.next(events);
      }),
      map(([layout]) => layout),
      catchError(() => {
        this.patchState({error: 'Не удалось загрузить данные умного дома'});
        return of(EMPTY_LAYOUT);
      }),
      finalize(() => this.patchState({loading: false})),
    );
  }

  getRoom(roomId: string): RoomVm | null {
    return this.buildDashboard(
      this.layoutSubject.value,
      this.catalogSubject.value,
      this.scenariosSubject.value,
      this.automationsSubject.value,
      this.eventsSubject.value,
    )
      .rooms
      .find((room) => room.id === roomId) ?? null;
  }

  getRoomWidgets(roomId: string): WidgetVm[] {
    return this.buildDashboard(
      this.layoutSubject.value,
      this.catalogSubject.value,
      this.scenariosSubject.value,
      this.automationsSubject.value,
      this.eventsSubject.value,
    )
      .widgets
      .filter((widget) => widget.roomId === roomId && !widget.hide)
      .sort((a, b) => a.order - b.order);
  }

  getCatalogForKind(kind: 'device' | 'sensor'): HomeAssistantCatalogWidget[] {
    const existing = new Set(this.layoutSubject.value.widgets.map((widget) => widget.entityId));
    return this.catalogSubject.value
      .filter((item) => kind === 'sensor' ? this.isSensorType(item.type) : !this.isSensorType(item.type))
      .filter((item) => !existing.has(item.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  createRoom(name: string, icon: string): Observable<void> {
    const layout = this.layoutSubject.value;
    const nextRoom: SmartHomeRoom = {
      id: this.createId(),
      name: name.trim(),
      icon,
      order: this.nextOrder(layout.rooms),
      hide: false,
    };

    return this.save({
      ...layout,
      rooms: [...layout.rooms, nextRoom],
    });
  }

  updateRoom(room: SmartHomeRoom): Observable<void> {
    const layout = this.layoutSubject.value;
    return this.save({
      ...layout,
      rooms: layout.rooms.map((item) => item.id === room.id ? room : item),
    });
  }

  deleteRoom(roomId: string): Observable<void> {
    const layout = this.layoutSubject.value;
    return this.save({
      rooms: layout.rooms.filter((room) => room.id !== roomId),
      widgets: layout.widgets.map((widget) => widget.roomId === roomId ? {...widget, roomId: null} : widget),
    });
  }

  addWidgetToRoom(roomId: string | null, catalogWidget: HomeAssistantCatalogWidget): Observable<void> {
    const layout = this.layoutSubject.value;
    const nextWidget: SmartHomeWidget = {
      id: this.createId(),
      entityId: catalogWidget.id,
      type: catalogWidget.type,
      name: catalogWidget.name,
      icon: catalogWidget.icon,
      order: this.nextOrder(layout.widgets.filter((widget) => (widget.roomId ?? null) === roomId)),
      size: 1,
      hide: false,
      roomId,
      settingsJson: '{}',
    };

    return this.save({
      ...layout,
      widgets: [...layout.widgets, nextWidget],
    });
  }

  removeWidget(widgetId: string): Observable<void> {
    const layout = this.layoutSubject.value;
    return this.save({
      ...layout,
      widgets: layout.widgets.filter((widget) => widget.id !== widgetId),
    });
  }

  setWidgetRoom(widgetId: string, roomId: string | null): Observable<void> {
    const layout = this.layoutSubject.value;
    return this.save({
      ...layout,
      widgets: layout.widgets.map((widget) => widget.id === widgetId ? {
        ...widget,
        roomId,
      } : widget),
    });
  }

  updateWidget(widget: SmartHomeWidget): Observable<void> {
    const layout = this.layoutSubject.value;
    return this.save({
      ...layout,
      widgets: layout.widgets.map((item) => item.id === widget.id ? widget : item),
    });
  }

  executeWidgetAction(widget: WidgetVm, action?: string, value?: number | string | null): Observable<void> {
    const selectedAction = action ?? this.defaultAction(widget);

    if (!selectedAction) {
      this.patchState({error: 'Для устройства нет доступного действия'});
      return of(void 0);
    }

    this.patchState({saving: true, error: null});

    return this.api.executeAction({
      entityId: widget.entityId,
      action: selectedAction,
      value,
    }).pipe(
      tap(() => {
        if (!this.uiStateSubject.value.realtimeConnected) this.refreshCatalog();
      }),
      catchError(() => {
        this.patchState({error: 'Не удалось выполнить действие устройства'});
        return of(void 0);
      }),
      finalize(() => this.patchState({saving: false})),
    );
  }

  defaultAction(widget: WidgetVm): string | null {
    const actions = new Set(widget.controls.map((control) => control.action));

    if (widget.type === 'cover') {
      if (isActiveWidgetState(widget.state) && actions.has('close')) {
        return 'close';
      }

      if (actions.has('open')) {
        return 'open';
      }

      return actions.has('toggle') ? 'toggle' : null;
    }

    if (actions.has('toggle')) {
      return 'toggle';
    }

    if (isActiveWidgetState(widget.state) && actions.has('turnOff')) {
      return 'turnOff';
    }

    if (actions.has('turnOn')) {
      return 'turnOn';
    }

    return widget.controls.find((control) => control.type === 'button')?.action ?? null;
  }

  private save(layout: SmartHomeLayout): Observable<void> {
    const normalized = this.normalizeLayout(layout);
    this.patchState({saving: true, error: null});

    return this.api.saveLayout(normalized).pipe(
      tap(() => this.layoutSubject.next(normalized)),
      catchError(() => {
        this.patchState({error: 'Не удалось сохранить изменения'});
        return EMPTY;
      }),
      finalize(() => this.patchState({saving: false})),
    );
  }

  private buildDashboard(
    layout: SmartHomeLayout,
    catalog: HomeAssistantCatalogWidget[],
    scenarios: SmartHomeScenario[],
    automations: SmartHomeAutomation[],
    events: SmartHomeEvent[],
  ): HomeDashboardVm {
    const catalogById = new Map(catalog.map((item) => [item.id, item]));
    const widgets = layout.widgets
      .map((widget) => this.buildWidgetVm(widget, catalogById.get(widget.entityId)))
      .sort((a, b) => a.order - b.order);
    const allRooms = layout.rooms
      .sort((a, b) => a.order - b.order)
      .map((room) => this.buildRoomVm(room, widgets));
    const rooms = allRooms.filter((room) => !room.hide);
    const unassignedWidgets = widgets.filter((widget) => !widget.roomId && !widget.hide);
    const savedIds = new Set(layout.widgets.map(widget => widget.entityId));
    const available = catalog.filter(item => !savedIds.has(item.id));
    const availableSensorCount = available.filter(item => this.isSensorType(item.type)).length;

    return {
      allRooms,
      rooms,
      widgets,
      unassignedWidgets,
      visibleRoomCount: rooms.length,
      availableDeviceCount: available.length - availableSensorCount,
      availableSensorCount,
      deviceCount: widgets.filter((widget) => !widget.isSensor && !widget.hide).length,
      sensorCount: widgets.filter((widget) => widget.isSensor && !widget.hide).length,
      hiddenWidgetCount: widgets.filter((widget) => widget.hide).length,
      scenarioCount: scenarios.length,
      automationCount: automations.length,
      eventCount: events.length,
    };
  }

  private buildRoomVm(room: SmartHomeRoom, widgets: WidgetVm[]): RoomVm {
    const roomWidgets = widgets.filter((widget) => widget.roomId === room.id && !widget.hide);
    const deviceCount = roomWidgets.filter((widget) => !widget.isSensor).length;
    const sensorCount = roomWidgets.filter((widget) => widget.isSensor).length;

    return {
      ...room,
      deviceCount,
      sensorCount,
      hiddenWidgetCount: widgets.filter((widget) => widget.roomId === room.id && widget.hide).length,
      summary: `${countText(deviceCount, DEVICE_FORMS)} | ${countText(sensorCount, SENSOR_FORMS)}`,
    };
  }

  private buildWidgetVm(widget: SmartHomeWidget, catalogItem?: HomeAssistantCatalogWidget): WidgetVm {
    const state = catalogItem?.state ?? 'unknown';
    return {
      ...widget,
      type: catalogItem?.type ?? widget.type,
      state,
      unit: catalogItem?.unit ?? null,
      isSensor: this.isSensorType(catalogItem?.type ?? widget.type),
      isOnline: state !== 'unavailable' && state !== 'unknown',
      catalogMatched: !!catalogItem,
      updatedAt: catalogItem?.lastUpdated ?? null,
      capabilities: catalogItem?.capabilities ?? [],
      controls: catalogItem?.controls ?? [],
      displayType: catalogItem?.displayType ?? null,
      attributes: catalogItem?.attributes ?? {},
    };
  }

  private normalizeLayout(layout: SmartHomeLayout | null | undefined): SmartHomeLayout {
    return {
      rooms: [...(layout?.rooms ?? [])]
        .map((room) => ({...room, id: room.id.trim()}))
        .sort((a, b) => a.order - b.order),
      widgets: [...(layout?.widgets ?? [])]
        .map((widget) => ({...widget, roomId: widget.roomId?.trim() || null}))
        .sort((a, b) => a.order - b.order),
    };
  }

  private patchState(patch: Partial<HomeUiState>): void {
    this.uiStateSubject.next({
      ...this.uiStateSubject.value,
      ...patch,
    });

    if (Object.prototype.hasOwnProperty.call(patch, 'error')) {
      this.scheduleErrorClear(patch.error ?? null);
    }
  }

  private scheduleErrorClear(error: string | null): void {
    this.clearErrorTimer();

    if (!error) {
      return;
    }

    this.errorClearTimer = setTimeout(() => {
      this.errorClearTimer = null;
      this.uiStateSubject.next({
        ...this.uiStateSubject.value,
        error: null,
      });
    }, ERROR_VISIBLE_TIMEOUT_MS);
  }

  private clearErrorTimer(): void {
    if (!this.errorClearTimer) {
      return;
    }

    clearTimeout(this.errorClearTimer);
    this.errorClearTimer = null;
  }

  private nextOrder(items: Array<{ order: number }>): number {
    return items.length ? Math.max(...items.map((item) => item.order)) + 1 : 1;
  }

  private isSensorType(type: string): boolean {
    return type === 'sensor' || type === 'binary_sensor';
  }

  private createId(): string {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID();
    }

    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}
