import { Component, EventEmitter, Input, Output } from '@angular/core';
import { moveItemInArray } from '@angular/cdk/drag-drop';
import { HomeAssistantCatalogWidget, ScenarioStep, SmartHomeLayout, StepKind } from '../../models/home.model';

export const actionNames: Record<string, string> = {
  turnOn: 'Включить', turnOff: 'Выключить', toggle: 'Переключить', brightness: 'Яркость', color: 'Цвет',
  open: 'Открыть', close: 'Закрыть', stop: 'Остановить', position: 'Открыть на', setTemperature: 'Температура',
  volume: 'Громкость', play: 'Воспроизвести', pause: 'Приостановить', activate: 'Активировать сцену', run: 'Запустить скрипт',
};

export function newStep(kind: StepKind = 'command'): ScenarioStep {
  switch (kind) {
    case 'delay': return {kind, seconds: 5};
    case 'wait': return {kind, seconds: 60, entityId: '', state: 'on'};
    case 'if': return {kind, entityId: '', state: 'on', steps: [newStep()], otherwise: []};
    case 'parallel': return {kind, steps: [newStep(), newStep()]};
    default: return {kind: 'command', entityId: '', action: ''};
  }
}

export function editableSteps(steps: ScenarioStep[]): ScenarioStep[] {
  if (!Array.isArray(steps)) return [];
  return steps.map(original => {
    if (!original || typeof original !== 'object') return newStep();
    const step = {...original, kind: original.kind ?? 'command' as StepKind};
    if (step.action === 'turn_on') step.action = 'turnOn';
    if (step.action === 'turn_off') step.action = 'turnOff';
    if (step.kind === 'if' || step.kind === 'parallel') step.steps = editableSteps(step.steps ?? []);
    if (step.kind === 'if') step.otherwise = editableSteps(step.otherwise ?? []);
    return step;
  });
}

@Component({
  selector: 'app-scenario-steps',
  templateUrl: './scenario-steps.component.html',
  styleUrls: ['./scenario-steps.component.scss'],
})
export class ScenarioStepsComponent {
  @Input({required: true}) steps!: ScenarioStep[];
  @Input({required: true}) catalog!: HomeAssistantCatalogWidget[];
  @Input({required: true}) layout!: SmartHomeLayout;
  @Input() depth = 1;
  @Input() parallel = false;
  @Output() changed = new EventEmitter<void>();
  readonly names = actionNames;
  readonly kinds: Array<{id: StepKind; name: string; icon: string}> = [
    {id: 'command', name: 'Устройство', icon: 'power_settings_new'},
    {id: 'delay', name: 'Пауза', icon: 'timer'},
    {id: 'wait', name: 'Ждать состояния', icon: 'hourglass_empty'},
    {id: 'if', name: 'Условие', icon: 'call_split'},
    {id: 'parallel', name: 'Параллельно', icon: 'view_week'},
  ];
  readonly rooms = new WeakMap<ScenarioStep, string>();
  readonly states = [
    ['on', 'Включено'], ['off', 'Выключено'], ['open', 'Открыто'], ['closed', 'Закрыто'],
    ['playing', 'Воспроизведение'], ['paused', 'Пауза'], ['idle', 'Ожидание'],
  ];

  move(from: number, to: number): void {
    moveItemInArray(this.steps, from, to);
    this.changed.emit();
  }

  add(): void {
    this.steps.push(newStep());
    this.changed.emit();
  }

  remove(index: number): void {
    this.steps.splice(index, 1);
    this.changed.emit();
  }

  changeKind(index: number, kind: StepKind): void {
    this.steps[index] = newStep(kind);
    this.changed.emit();
  }

  filterRoom(step: ScenarioStep, roomId: string): void {
    this.rooms.set(step, roomId);
    this.selectEntity(step, '');
  }

  devices(step: ScenarioStep): HomeAssistantCatalogWidget[] {
    const roomId = this.rooms.get(step);
    const ids = roomId && new Set(this.layout.widgets.filter(w => w.roomId === roomId).map(w => w.entityId));
    return this.catalog.filter(d => (!ids || ids.has(d.id)) && (step.kind !== 'command' || d.capabilities.length));
  }

  label(item: HomeAssistantCatalogWidget): string {
    const saved = this.layout.widgets.find(w => w.entityId === item.id);
    const room = this.layout.rooms.find(r => r.id === saved?.roomId);
    return (saved?.name || item.name) + (room ? ' · ' + room.name : '');
  }

  byId(_: number, item: HomeAssistantCatalogWidget): string { return item.id; }

  device(step: ScenarioStep): HomeAssistantCatalogWidget | undefined {
    return this.catalog.find(item => item.id === step.entityId);
  }

  selectEntity(step: ScenarioStep, id: string): void {
    step.entityId = id;
    const item = this.device(step);
    if (step.kind === 'command') this.selectAction(step, item?.capabilities[0] ?? '');
    else {
      step.state = item?.state ?? '';
      this.changed.emit();
    }
  }

  selectAction(step: ScenarioStep, action: string): void {
    step.action = action;
    const control = this.device(step)?.controls.find(c => c.action === action);
    const defaults: Record<string, number> = {setTemperature: 22, brightness: 128, volume: 0.25, position: 50};
    step.value = control?.type === 'colorPicker' ? '#ffa552' :
      control?.type === 'slider' || control?.type === 'stepper'
        ? Math.min(control.max ?? Infinity, Math.max(control.min ?? 0, defaults[action] ?? control.min ?? 0))
        : undefined;
    this.changed.emit();
  }
}
