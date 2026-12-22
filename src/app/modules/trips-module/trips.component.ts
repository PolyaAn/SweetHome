import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, ViewChild,
  computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { TripsApiService } from './trips-api.service';
import { KINDS, Place, Trip, dates, mapLink, newPlace, newTrip, normalize } from './trips.model';

function customId() {
  return 'custom-' + crypto.getRandomValues(new Uint32Array(4)).join('-');
}

type Editor = 'trip' | 'place' | 'deleteTrip' | 'deletePlace';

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

  readonly id = this.route.snapshot.paramMap.get('city');
  readonly trips = signal<Trip[]>([]);
  readonly trip = computed(() => this.trips().find(t => t.id === this.id));
  readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  readonly busy = signal(false);
  readonly ready = computed(() => this.status() === 'ready' && !this.busy());
  readonly showPlaces = signal(this.route.snapshot.queryParamMap.has('places'));
  readonly query = signal('');
  readonly category = signal<Place['kind'] | ''>('');
  readonly favorites = signal(false);
  readonly kinds = KINDS;
  readonly typeOptions = Object.keys(KINDS) as Place['kind'][];
  readonly stars = [1, 2, 3, 4, 5];
  readonly mapLink = mapLink;
  readonly dates = dates;

  readonly entries = computed(() => {
    const trips = this.id ? this.trips().filter(t => t.id === this.id) : this.trips();
    return trips.flatMap(trip => trip.places.map(place => ({ trip, place })));
  });

  readonly visiblePlaces = computed(() => {
    const term = normalize(this.query());
    const category = this.category();
    const favorites = this.favorites();
    return this.entries().filter(({ trip, place }) =>
      (!category || category === place.kind) && (!favorites || place.wouldReturn) &&
      normalize([trip.name, trip.country, place.name, place.address, place.note, KINDS[place.kind]].join(' ')).includes(term));
  });

  readonly visibleTrips = computed(() => {
    const term = normalize(this.query());
    const matches = new Set(this.visiblePlaces().map(entry => entry.trip.id));
    return this.trips().filter(t => matches.has(t.id) ||
      normalize([t.name, t.country, t.notes, dates(t)].join(' ')).includes(term));
  });

  editor: Editor | null = null;
  draftTrip = newTrip();
  place = newPlace('sight');
  readonly error = signal('');
  readonly conflict = signal(false);
  private original = '';

  constructor() {
    this.host.nativeElement.closest('main')?.scrollTo(0, 0);
    this.load();
  }

  resetFilters() {
    this.category.set('');
    this.query.set('');
    this.favorites.set(false);
  }

  private setTrips(trips: Trip[]) {
    this.trips.set([...trips].sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')));
  }

  load() {
    this.status.set('loading');
    this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: trips => {
        this.setTrips(trips);
        this.status.set('ready');
      },
      error: () => this.status.set('error'),
    });
  }

  open(editor: Editor, trip?: Trip, place?: Place) {
    this.error.set('');
    this.conflict.set(false);
    this.editor = editor;
    this.draftTrip = trip ? { ...trip } : newTrip();
    this.place = place ? { ...place } : newPlace(this.category() || 'sight');
    this.original = this.draft();
    this.changes.detectChanges();
    this.panel.nativeElement.showModal();
  }

  private draft() {
    return JSON.stringify([this.draftTrip, this.place]);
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
    if (this.editor === 'deletePlace' && !this.conflict()) {
      this.editor = 'place';
      return;
    }
    if (this.canDeactivate()) this.dismiss();
  }

  private dismiss() {
    this.panel.nativeElement.close();
    this.editor = null;
  }

  submit() {
    if (!this.ready() || this.conflict()) return;
    const trip = this.draftTrip;
    if (this.editor === 'trip') {
      const name = trip.name.trim();
      if (!name) return this.error.set('Введите название города.');
      const startDate = trip.startDate || null;
      const endDate = trip.endDate || null;
      if (endDate && !startDate) return this.error.set('Укажите дату начала поездки.');
      if (startDate && endDate && startDate > endDate) {
        return this.error.set('Дата возвращения раньше начала поездки.');
      }
      this.save({ ...trip, id: trip.id || customId(), name, country: trip.country.trim(),
        startDate, endDate, notes: trip.notes.trim() }, 'Поездка сохранена', !trip.id);
    } else if (this.editor === 'place') {
      const place = { ...this.place, name: this.place.name.trim(), note: this.place.note.trim(),
        address: this.place.address?.trim() || null, day: this.place.day || 0 };
      if (!place.name) return this.error.set('Введите название места.');
      if (!Number.isInteger(place.day) || place.day < 0 || place.day > 365) {
        return this.error.set('День поездки должен быть от 1 до 365. Поле можно оставить пустым.');
      }
      if (!place.id && trip.places.length >= 100) return this.error.set('В этой поездке уже 100 мест.');
      const places = place.id ? trip.places.map(p => p.id === place.id ? place : p)
        : [...trip.places, { ...place, id: customId() }];
      this.save({ ...trip, places }, 'Место сохранено');
    } else if (this.editor === 'deletePlace') {
      this.save({ ...trip, places: trip.places.filter(p => p.id !== this.place.id) }, 'Место удалено');
    } else if (this.editor === 'deleteTrip') {
      this.busy.set(true);
      this.api.remove(trip).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
        .subscribe({
          next: () => {
            this.dismiss();
            this.router.navigate(['/trips'], { replaceUrl: true });
          },
          error: e => this.failed(e),
        });
    }
  }

  private save(value: Trip, message: string, created = false) {
    if (!this.ready()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.save(value).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(false)))
      .subscribe({
        next: saved => {
          this.setTrips([saved, ...this.trips().filter(t => t.id !== saved.id)]);
          if (this.editor === 'place' && !this.place.id) this.resetFilters();
          if (this.editor) this.dismiss();
          this.toast.success(message);
          if (created) this.router.navigate(['/trips', saved.id]);
        },
        error: e => this.failed(e),
      });
  }

  private failed(error: HttpErrorResponse) {
    const conflict = error.status === 409;
    const message = conflict ? 'Запись изменилась на другом устройстве. Закройте окно и проверьте свежую версию.'
      : 'Не удалось сохранить изменения. Попробуйте ещё раз.';
    this.conflict.set(conflict);
    if (this.editor) this.error.set(message);
    else this.toast.error(message);
    if (conflict) this.load();
  }

}
