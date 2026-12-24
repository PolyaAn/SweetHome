import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize, Observable, Subscription } from 'rxjs';
import { ScenarioRun, ScenarioStep, SmartHomeScenario } from '../../models/home.model';
import { HomeApiService } from '../../services/home-api.service';
import { HomeFacadeService } from '../../services/home-facade.service';
import { actionNames, editableSteps, newStep } from './scenario-steps.component';

@Component({
  selector: 'app-scenarios',
  templateUrl: './scenarios.component.html',
  styleUrls: ['./scenarios.component.scss'],
})
export class ScenariosComponent implements OnInit, OnDestroy {
  readonly icons = [
    ['play_circle', 'Сценарий'], ['movie', 'Кино'], ['bedtime', 'Сон'], ['wb_sunny', 'Утро'],
    ['home', 'Дом'], ['directions_walk', 'Уход'], ['lightbulb', 'Свет'], ['weekend', 'Отдых'],
  ];
  readonly actionNames = actionNames;
  readonly statuses: Record<string, string> = {
    running: 'Выполняется', cancelled: 'Остановлен', interrupted: 'Прерван', failed: 'Ошибка',
    completed: 'Выполнено', accepted: 'Команда принята',
  };
  readonly editing = this.route.snapshot.data['feature'] !== 'scenarios';
  readonly editId = this.route.snapshot.paramMap.get('id');
  draft: SmartHomeScenario = {id: '', name: '', icon: 'play_circle', pinned: false, actions: [newStep()]};
  history = this.route.snapshot.queryParamMap.has('history');
  runs: ScenarioRun[] = [];
  testId = '';
  busy = false;
  loading = false;
  error = '';
  notice = '';
  revision = 0;
  private readonly subscriptions = new Subscription();

  constructor(readonly facade: HomeFacadeService, private api: HomeApiService, private route: ActivatedRoute,
              private router: Router) {}

  ngOnInit(): void {
    this.subscriptions.add(this.facade.runs$.subscribe(runs => this.runs = runs));
    this.facade.refreshRuns();
    if (this.editId) this.loadDraft(this.editId);
  }

  ngOnDestroy(): void { this.subscriptions.unsubscribe(); }

  private loadDraft(id: string): void {
    this.loading = true;
    this.subscriptions.add(this.api.getScenario(id).subscribe({
      next: item => {
        this.draft = {...item, icon: this.icon(item.icon), actions: editableSteps(Array.isArray(item.actions) ? item.actions : [])};
        this.loading = false;
      },
      error: () => { this.error = 'Не удалось открыть сценарий. Вернитесь к списку и обновите страницу.'; },
    }));
  }

  icon(name: string): string {
    return name && name !== 'panel-top' ? name : 'play_circle';
  }

  changed(): void {
    this.notice = '';
    this.error = '';
    this.revision++;
  }

  stepCount(steps: ScenarioStep[] | undefined): number {
    return Array.isArray(steps)
      ? steps.reduce((n, step) => n + 1 + this.stepCount(step?.steps) + this.stepCount(step?.otherwise), 0)
      : 0;
  }

  latest(id: string): ScenarioRun | undefined { return this.runs.find(run => run.scenarioId === id); }
  get testRun(): ScenarioRun | undefined { return this.runs.find(run => run.id === this.testId); }

  private perform<T>(request: Observable<T>, onSuccess: (result: T) => void): void {
    if (this.busy) return;
    this.busy = true;
    this.notice = this.error = '';
    this.subscriptions.add(request.pipe(finalize(() => this.busy = false)).subscribe({
      next: onSuccess,
      error: err => {
        this.error = err.status === 403 ? 'Нет доступа к одному из устройств.' :
          err.status === 404 ? 'Сценарий или запуск уже недоступен.' :
          err.status >= 500 ? 'Нет ответа от сервера или Home Assistant. Проверьте историю перед повтором.' :
          err.error?.details || err.error?.message || 'Не удалось выполнить запрос.';
        this.facade.refreshRuns();
      },
    }));
  }

  submit(mode: 'validate' | 'test' | 'save'): void {
    const draft = {...this.draft, name: this.draft.name.trim()};
    if (!draft.name || !draft.actions.length) {
      this.error = 'Введите название и добавьте хотя бы одну команду.';
      return;
    }
    const version = this.revision;
    if (mode === 'validate') {
      this.perform(this.api.validateScenario(draft), () => {
        if (version === this.revision) this.notice = 'Проверка пройдена. Команды не отправлялись.';
      });
    } else if (mode === 'test') {
      if (!confirm('Запустить черновик «' + draft.name + '»? Устройства получат реальные команды. Изменения не сохранятся.')) return;
      this.perform(this.api.testScenario(draft), run => {
        this.testId = run.id;
        this.facade.trackStart(run);
      });
    } else {
      this.perform(this.editId ? this.api.updateScenario(draft) : this.api.createScenario(draft), () => {
        this.facade.refreshScenarios();
        this.router.navigate(['/home/scenarios']);
      });
    }
  }

  launch(item: SmartHomeScenario): void {
    this.perform(this.api.startScenario(item.id), run => this.facade.trackStart(run));
  }

  stop(run: ScenarioRun): void {
    this.perform(this.api.stopRun(run.id), () => this.facade.refreshRuns());
  }

  duplicate(item: SmartHomeScenario): void {
    const copy = {...item, id: '', pinned: false, name: item.name.slice(0, 91) + ' · копия'};
    this.perform(this.api.createScenario(copy), saved => {
      this.facade.refreshScenarios();
      this.router.navigate(['/home/scenarios', saved.id, 'edit']);
    });
  }

  remove(item: SmartHomeScenario): void {
    if (!confirm('Удалить «' + item.name + '»? История запусков сохранится.')) return;
    this.perform(this.api.deleteScenario(item.id), () => this.facade.refreshScenarios());
  }

  trackId(_: number, item: {id: string}): string { return item.id; }
}
