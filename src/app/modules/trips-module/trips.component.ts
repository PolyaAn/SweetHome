import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, ViewChild,
  computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { GUIDES } from './guides';
import { TripsApiService } from './trips-api.service';
import { City, GuideEntry, KINDS, Place, Trip, dayLink, groupPlan, mapLink, newTrip, normalize } from './trips.model';

function customId() {
  return 'custom-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
}

type Tab = 'route' | 'stay' | 'plan';
type Editor = 'city' | 'notes' | 'place' | 'delete';

@Component({
  selector: 'app-trips',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './trips.component.html',
  styleUrl: './trips.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TripsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(TripsApiService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly changes = inject(ChangeDetectorRef);
  private readonly host = inject(ElementRef<HTMLElement>);
  @ViewChild('panel', { static: true }) panel!: ElementRef<HTMLDialogElement>;
  @ViewChild('tabs') tabs?: ElementRef<HTMLElement>;

  readonly id = this.route.snapshot.paramMap.get('city');
  readonly compact = window.matchMedia('(max-width: 740px)').matches;
  readonly guide = GUIDES.find(g => g.id === this.id);
  readonly query = signal(this.route.snapshot.queryParamMap.get('q') ?? '');
  readonly mine = signal(this.route.snapshot.queryParamMap.has('mine'));
  readonly filters = computed(() => ({ q: this.query() || null, mine: this.mine() ? 1 : null }));
  readonly trips = signal<Trip[]>([]);
  readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  readonly busy = signal(false);
  readonly ready = computed(() => this.status() === 'ready' && !this.busy());
  readonly cities = computed(() => {
    const trips = this.trips();
    const cities: City[] = this.mine() ? trips : [
      ...trips.filter(t => !GUIDES.some(g => g.id === t.id)), ...GUIDES,
    ];
    const term = normalize(this.query());
    return cities.map(city => ({
      ...city, guide: GUIDES.find(g => g.id === city.id), trip: trips.find(t => t.id === city.id),
    })).filter(city => normalize(city.name + ' ' + city.country).includes(term));
  });
  readonly trip = computed(() => this.trips().find(t => t.id === this.id)
    ?? (this.guide && newTrip(this.guide)));
  readonly tab = signal<Tab>(this.guide && !this.mine() ? 'route' : 'plan');
  readonly days = [1, 2].map(day => ({
    day, entries: this.guide?.entries.filter(e => e.day === day) ?? [],
  }));
  readonly stays = [
    { title: 'Где остановиться', items: this.guide?.entries.filter(e => e.kind === 'area') ?? [] },
    { title: 'Отели', items: this.guide?.entries.filter(e => e.kind === 'hotel') ?? [] },
  ];
  readonly plan = computed(() => {
    const trip = this.trip();
    return trip ? groupPlan(this.guide, trip) : [];
  });
  private readonly groups = computed(() => {
    if (this.tab() === 'plan') return this.plan();
    if (this.tab() === 'stay') return this.stays;
    return this.days.map(({day, entries}) => ({ title: 'День ' + day, items: entries }));
  });
  readonly sections = computed(() => this.groups().map(group => ({
    ...group, url: dayLink(this.trip()!, group.items),
  })));
  readonly kinds = KINDS;
  readonly typeOptions = Object.keys(KINDS) as Place['kind'][];
  readonly mapLink = mapLink;

  editor: Editor | null = null;
  cityName = '';
  country = '';
  notes = '';
  place!: Place;
  readonly error = signal('');
  readonly conflict = signal(false);
  private original = '';

  constructor() {
    // SweetHome scrolls its main container instead of the window.
    this.host.nativeElement.closest('main')?.scrollTo(0, 0);
    this.load();
  }

  select(tab: Tab) {
    this.tab.set(tab);
    this.changes.detectChanges();
    this.tabs?.nativeElement.scrollIntoView({ block: 'start' });
  }

  jump() {
    this.host.nativeElement.querySelectorAll('.heading')[1]?.scrollIntoView({ block: 'start' });
  }

  load() {
    this.status.set('loading');
    this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: trips => {
        this.trips.set(trips);
        this.status.set('ready');
      },
      error: () => this.status.set('error'),
    });
  }

  savedAll(items: GuideEntry[]) {
    return items.every(item => this.trip()?.saved.includes(item.id));
  }

  saveEntries(items: GuideEntry[]) {
    const trip = this.trip()!;
    const saved = new Set(trip.saved);
    const remove = items.length === 1 && saved.has(items[0].id);
    for (const item of items) {
      if (remove) saved.delete(item.id);
      else saved.add(item.id);
    }
    this.save({ ...trip, saved: [...saved] }, remove ? 'Убрано из плана' : 'Добавлено в план');
  }

  open(editor: Editor, place?: Place) {
    this.error.set('');
    this.conflict.set(false);
    this.editor = editor;
    this.cityName = this.trip()?.name ?? this.query().trim().slice(0, 120);
    this.country = this.trip()?.country ?? '';
    this.notes = this.trip()?.notes ?? '';
    this.place = place ? { ...place } : { id: '', name: '', kind: 'sight', day: 0, note: '' };
    this.original = this.draft();
    // Render the fields first so the dialog focuses the first input or Cancel.
    this.changes.detectChanges();
    this.panel.nativeElement.showModal();
  }

  private draft() {
    return JSON.stringify([this.cityName, this.country, this.notes, this.place]);
  }

  private dirty() {
    return !!this.editor && this.original !== this.draft();
  }

  canDeactivate() {
    return !this.busy() && (!this.dirty() || window.confirm('Закрыть без сохранения изменений?'));
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent) {
    if (this.busy() || this.dirty()) event.preventDefault();
  }

  close() {
    if (this.canDeactivate()) this.dismiss();
  }

  private dismiss() {
    this.panel.nativeElement.close();
    this.editor = null;
  }

  submit() {
    if (!this.ready() || this.conflict()) return;
    const trip = this.trip();
    if (this.editor === 'city') {
      const name = this.cityName.trim();
      const country = this.country.trim();
      if (!name) return this.error.set('Введите название города.');
      const duplicate = [...GUIDES, ...this.trips()].find(city =>
        city.id !== this.id && normalize(city.name) === normalize(name) &&
        (!country || !city.country || normalize(country) === normalize(city.country)));
      if (duplicate) return this.error.set('Такой город уже есть. Откройте его в списке городов.');
      const value = trip ?? newTrip({ name, country, id: customId() });
      this.save({ ...value, name, country }, 'Город сохранён', !trip);
    } else if (trip && this.editor === 'notes') {
      this.save({ ...trip, notes: this.notes.trim() }, 'Заметки сохранены');
    } else if (trip && this.editor === 'place') {
      const place = { ...this.place, name: this.place.name.trim(), note: this.place.note.trim() };
      if (!place.name) return this.error.set('Введите название места.');
      if (!Number.isInteger(place.day) || place.day < 0 || place.day > 365) {
        return this.error.set('Укажите день от 1 до 365 или 0 для места без даты.');
      }
      if (!place.id && trip.places.length >= 100) return this.error.set('В плане уже 100 своих мест.');
      const places = place.id ? trip.places.map(p => p.id === place.id ? place : p)
        : [...trip.places, { ...place, id: customId() }];
      this.save({ ...trip, places }, 'Место сохранено');
    } else if (trip && this.editor === 'delete') {
      this.busy.set(true);
      this.api.remove(trip).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
        .subscribe({
          next: () => {
            this.dismiss();
            this.trips.update(all => all.filter(t => t.id !== trip.id));
            if (!this.guide) this.router.navigate(['/trips'], { replaceUrl: true });
            else this.tab.set('route');
          },
          error: e => this.failed(e),
        });
    }
  }

  removePlace() {
    const trip = this.trip()!;
    if (window.confirm('Удалить место из плана?')) {
      this.save({ ...trip, places: trip.places.filter(p => p.id !== this.place.id) }, 'Место удалено');
    }
  }

  private save(value: Trip, message: string, created = false) {
    if (!this.ready()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.save(value).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: saved => {
          this.trips.update(all => [saved, ...all.filter(t => t.id !== saved.id)]);
          if (this.editor) this.dismiss();
          this.toast.success(message);
          if (created) this.router.navigate(['/trips', saved.id]);
        },
        error: e => this.failed(e),
      });
  }

  private failed(error: HttpErrorResponse) {
    const conflict = error.status === 409;
    const message = conflict ? 'План изменился на другом устройстве. Откройте свежую версию и повторите действие.'
      : 'Не удалось сохранить изменения. Попробуйте ещё раз.';
    this.conflict.set(conflict);
    if (this.editor) this.error.set(message);
    else this.toast.error(message);
    if (conflict) this.load();
  }

  async copy(trip: Trip) {
    const lines = [trip.name, trip.notes];
    for (const section of this.plan()) {
      lines.push('', section.title);
      for (const item of section.items) {
        lines.push([item.time, item.name, item.note].filter(Boolean).join(' · '), mapLink(trip, item));
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      this.toast.success('План скопирован');
    } catch {
      this.toast.error('Нет доступа к буферу обмена.');
    }
  }
}
