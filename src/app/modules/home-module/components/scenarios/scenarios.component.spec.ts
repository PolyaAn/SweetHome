import { CommonModule } from '@angular/common';
import { DragDropModule } from '@angular/cdk/drag-drop';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { MatIconModule } from '@angular/material/icon';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject, of } from 'rxjs';
import { ScenarioRun, SmartHomeScenario } from '../../models/home.model';
import { HomeApiService } from '../../services/home-api.service';
import { HomeFacadeService } from '../../services/home-facade.service';
import { ScenarioStepsComponent } from './scenario-steps.component';
import { ScenariosComponent } from './scenarios.component';

describe('ScenariosComponent', () => {
  const item: SmartHomeScenario = {
    id: 'one', name: 'Кино', icon: 'movie', pinned: true,
    actions: [{entityId: 'light.lamp', action: 'turn_on'}],
  };
  const run: ScenarioRun = {
    id: 'r', name: 'Кино', scenarioId: null, status: 'running', startedAt: '2026-01-01T10:00:00Z', steps: [],
  };
  let api: jasmine.SpyObj<HomeApiService>;
  let fixture: ComponentFixture<ScenariosComponent>;
  let component: ScenariosComponent;
  let runs: BehaviorSubject<ScenarioRun[]>;
  let page: HTMLElement;

  function open(feature: string): void {
    api = jasmine.createSpyObj<HomeApiService>('api', [
      'createScenario', 'getScenario', 'updateScenario', 'validateScenario', 'testScenario', 'stopRun', 'deleteScenario',
    ]);
    api.getScenario.and.returnValue(of(item));
    api.createScenario.and.returnValue(of({...item, id: 'copy'}));
    api.updateScenario.and.returnValue(of(item));
    api.validateScenario.and.returnValue(of(undefined));
    api.deleteScenario.and.returnValue(of(undefined));
    api.testScenario.and.returnValue(of(run));
    api.stopRun.and.returnValue(of(undefined));
    runs = new BehaviorSubject<ScenarioRun[]>([]);
    const lamp = {id: 'light.lamp', name: 'Лампа', state: 'off', capabilities: ['turnOn', 'brightness'],
      controls: [{type: 'slider', action: 'brightness', min: 0, max: 255, step: 1}]};
    TestBed.configureTestingModule({
      declarations: [ScenariosComponent, ScenarioStepsComponent],
      imports: [CommonModule, FormsModule, MatIconModule, DragDropModule, RouterTestingModule],
      providers: [
        {provide: HomeApiService, useValue: api},
        {provide: ActivatedRoute, useValue: {snapshot: {
          data: {feature}, queryParamMap: convertToParamMap({}),
          paramMap: convertToParamMap(feature === 'scenarioEdit' ? {id: item.id} : {}),
        }}},
        {provide: HomeFacadeService, useValue: {
          catalog$: of([lamp, {...lamp, id: 'light.other'}, {...lamp, id: 'sensor.door', capabilities: []}]),
          layout$: of({rooms: [{id: 'room', name: 'Зал'}], widgets: [{roomId: 'room', entityId: lamp.id}]}),
          scenarios$: of([item]), uiState$: of({}), runs$: runs, refreshRuns() {}, refreshScenarios() {},
          trackStart: (value: ScenarioRun) => runs.next([value]),
        }},
      ],
    });
    spyOn(TestBed.inject(Router), 'navigate');
    fixture = TestBed.createComponent(ScenariosComponent);
    component = fixture.componentInstance;
    page = fixture.nativeElement;
    fixture.detectChanges();
  }

  it('filters devices, edits a numeric control, moves a group and saves the nested draft', () => {
    open('scenarioCreate');
    component.draft.name = 'Кино';
    const editor: ScenarioStepsComponent = fixture.debugElement.query(By.directive(ScenarioStepsComponent)).componentInstance;
    const step = editor.steps[0];
    expect(editor.devices(step).length).toBe(2);
    editor.filterRoom(step, 'room');
    expect(editor.devices(step).map(d => d.id)).toEqual(['light.lamp']);
    editor.selectEntity(step, 'light.lamp');
    editor.selectAction(step, 'brightness');
    fixture.detectChanges();
    const input = page.querySelector<HTMLInputElement>('input[type=number]')!;
    input.value = '85';
    input.dispatchEvent(new Event('input'));
    editor.add();
    editor.changeKind(1, 'if');
    editor.selectEntity(editor.steps[1], 'sensor.door');
    editor.steps[1].steps = [{kind: 'delay', seconds: 2}];
    editor.move(1, 0);
    fixture.detectChanges();
    expect(page.textContent).toContain('Иначе');
    expect(component.stepCount(editor.steps)).toBe(3);
    component.submit('save');
    expect(api.createScenario.calls.mostRecent().args[0].actions).toEqual([
      jasmine.objectContaining({kind: 'if', state: 'off'}),
      jasmine.objectContaining({kind: 'command', value: 85, action: 'brightness'}),
    ]);
  });

  it('validates without dispatch, asks before testing and shows a stop button for the draft', () => {
    open('scenarioEdit');
    const consent = spyOn(window, 'confirm').and.returnValues(false, true);
    component.submit('validate');
    expect(api.validateScenario).toHaveBeenCalled();
    expect(consent).not.toHaveBeenCalled();
    component.submit('test');
    expect(api.testScenario).not.toHaveBeenCalled();
    component.submit('test');
    fixture.detectChanges();
    expect(api.testScenario).toHaveBeenCalledTimes(1);
    page.querySelector<HTMLButtonElement>('.test .stop')!.click();
    expect(api.stopRun).toHaveBeenCalledWith('r');
    expect(api.updateScenario).not.toHaveBeenCalled();
  });

  it('edits legacy actions without mutating the original and keeps pinning', () => {
    open('scenarioEdit');
    expect(component.draft.actions[0].action).toBe('turnOn');
    expect(item.actions[0].action).toBe('turn_on');
    component.submit('save');
    expect(api.updateScenario).toHaveBeenCalledWith(jasmine.objectContaining({id: item.id, pinned: true}));
    expect(api.createScenario).not.toHaveBeenCalled();
  });

  it('duplicates without sharing an id or pin and confirms deletion', () => {
    open('scenarios');
    component.duplicate(item);
    expect(api.createScenario).toHaveBeenCalledWith(jasmine.objectContaining({id: '', pinned: false}));
    spyOn(window, 'confirm').and.returnValues(false, true);
    component.remove(item);
    expect(api.deleteScenario).not.toHaveBeenCalled();
    component.remove(item);
    expect(api.deleteScenario).toHaveBeenCalledWith(item.id);
  });

  it('shows live progress, blocks deletion while running and displays a step error', () => {
    open('scenarios');
    runs.next([{...run, scenarioId: item.id}]);
    fixture.detectChanges();
    expect(page.querySelector<HTMLButtonElement>('.delete')!.disabled).toBeTrue();
    expect(page.querySelector('.stop')).toBeTruthy();
    runs.next([{...run, scenarioId: item.id, status: 'failed',
      steps: [{path: '2', kind: 'wait', label: 'Дверь', status: 'failed', error: 'Истекло время'}]}]);
    page.querySelector<HTMLButtonElement>('.last')!.click();
    fixture.detectChanges();
    expect(page.textContent).toContain('Истекло время');
  });
});
