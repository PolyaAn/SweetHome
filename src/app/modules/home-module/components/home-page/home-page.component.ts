import { ChangeDetectionStrategy, Component } from '@angular/core';
import { combineLatest, map, Observable } from 'rxjs';
import { HomeDashboardVm, HomeUiState, WidgetVm } from '../../models/home.model';
import {
  countText,
  DEVICE_FORMS,
  EVENT_FORMS,
  ROOM_FORMS,
  RULE_FORMS,
  SCENARIO_FORMS,
  SENSOR_FORMS,
  RussianPluralForms,
} from '../../utils/home-declension';
import { HomeFacadeService } from '../../services/home-facade.service';

type MenuItem = {
  label: string;
  icon: string;
  route: string;
  color: string;
  countKey?: keyof HomeDashboardVm;
  forms?: RussianPluralForms;
  caption?: string;
};

@Component({
  selector: 'app-home-page',
  templateUrl: './home-page.component.html',
  styleUrl: './home-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePageComponent {
  readonly dashboard$: Observable<HomeDashboardVm> = this.facade.dashboard$;
  readonly uiState$: Observable<HomeUiState> = this.facade.uiState$;
  readonly shortcuts$ = combineLatest([this.facade.scenarios$, this.facade.runs$]).pipe(
    map(([items, runs]) => items.filter(item => item.pinned).map(item => ({
      item, run: runs.find(run => run.scenarioId === item.id),
    }))),
  );
  readonly menuItems: MenuItem[] = [
    {label: 'Комнаты', icon: 'meeting_room', route: '/home/rooms', color: 'orange', countKey: 'visibleRoomCount', forms: ROOM_FORMS},
    {label: 'Устройства', icon: 'power', route: '/home/devices', color: 'blue', countKey: 'deviceCount', forms: DEVICE_FORMS},
    {label: 'Датчики', icon: 'sensors', route: '/home/sensors', color: 'cyan', countKey: 'sensorCount', forms: SENSOR_FORMS},
    {label: 'Сценарии', icon: 'play_circle', route: '/home/scenarios', color: 'gold', countKey: 'scenarioCount', forms: SCENARIO_FORMS},
    {label: 'Автоматизации', icon: 'rule', route: '/home/automations', color: 'green', countKey: 'automationCount', forms: RULE_FORMS},
    {label: 'Журнал событий', icon: 'history', route: '/home/events', color: 'orange', countKey: 'eventCount', forms: EVENT_FORMS},
  ];

  constructor(readonly facade: HomeFacadeService) {
  }

  reload(): void {
    this.facade.load().subscribe();
  }

  metric(widgets: WidgetVm[], type: 'temperature' | 'humidity' | 'air'): string {
    const deviceClass = type === 'air' ? 'aqi' : type;
    const match = widgets.find(widget => widget.isOnline && widget.attributes['device_class'] === deviceClass)
      ?? widgets.find(widget => widget.isOnline && `${widget.name} ${widget.entityId}`.toLowerCase().includes(type));

    if (!match) {
      return '—';
    }

    return `${match.state}${match.unit ? ' ' + match.unit : ''}`;
  }

  menuCaption(item: MenuItem, dashboard: HomeDashboardVm): string {
    if (item.countKey && item.forms) {
      const available = this.catalogCount(item, dashboard);
      if (available) {
        return countText(available, item.forms) + ' в каталоге';
      }
      const count = Number(dashboard[item.countKey]);
      return countText(count, item.forms);
    }

    return item.caption ?? '';
  }

  catalogCount(item: MenuItem, dashboard: HomeDashboardVm): number {
    if (item.countKey === 'deviceCount' && !dashboard.deviceCount) {
      return dashboard.availableDeviceCount;
    }
    if (item.countKey === 'sensorCount' && !dashboard.sensorCount) {
      return dashboard.availableSensorCount;
    }
    return 0;
  }
}
