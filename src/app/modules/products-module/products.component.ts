import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener,
  OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { Product, ProductFields, ProductKind, ProductsApiService } from './products-api.service';

function normalize(value: string) {
  return value.trim().toLowerCase().replace(/ё/g, 'е');
}

@Component({
  selector: 'app-products',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './products.component.html',
  styleUrl: './products.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProductsComponent implements OnInit {
  private readonly api = inject(ProductsApiService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly cdr = inject(ChangeDetectorRef);
  @ViewChild('panel', { static: true }) private panel!: ElementRef<HTMLDialogElement>;

  readonly state = signal<'loading' | 'ready' | 'error' | 'unauthorized'>('loading');
  readonly items = signal<Product[]>([]);
  readonly byId = computed(() => new Map(this.items().map(item => [item.id, item])));
  readonly usedBy = computed(() => {
    const parents = new Map<string, Product[]>();
    for (const recipe of this.items()) {
      for (const { itemId } of recipe.ingredients) {
        if (!parents.has(itemId)) parents.set(itemId, []);
        parents.get(itemId)!.push(recipe);
      }
    }
    return parents;
  });
  readonly scope = signal<ProductKind | 'all'>('all');
  readonly query = signal('');
  readonly filters = computed(() => {
    const all = this.items().length;
    const products = this.items().filter(item => item.kind === 'product').length;
    return [
      { id: 'all', label: 'Все', count: all },
      { id: 'product', label: 'Продукты', count: products },
      { id: 'recipe', label: 'Рецепты', count: all - products },
    ] as const;
  });
  readonly visible = computed(() => {
    const term = normalize(this.query());
    const scope = this.scope();
    return this.items().filter(item => (scope === 'all' || scope === item.kind) &&
      (!term || normalize(item.name).includes(term) || item.ingredients.some(
        i => normalize(this.byId().get(i.itemId)?.name ?? '').includes(term))));
  });

  readonly selected = signal<Product | null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  history: Product[] = [];
  confirmingDelete = false;
  readonly draft = signal<ProductFields | null>(null);
  private original = '';
  readonly ingredientQuery = signal('');
  readonly maxIngredients = 100;
  readonly canCreateProduct = computed(() => {
    const name = normalize(this.ingredientQuery());
    return name && !this.items().some(item => item.kind === 'product' && normalize(item.name) === name);
  });
  // Exclude the current recipe and every recipe that already depends on it.
  private readonly unavailable = computed(() => {
    const blocked = new Set<string>();
    const current = this.selected();
    if (current) blocked.add(current.id);
    for (const id of blocked) {
      for (const parent of this.usedBy().get(id) ?? []) blocked.add(parent.id);
    }
    return blocked;
  });
  readonly options = computed(() => {
    const term = normalize(this.ingredientQuery());
    const included = new Set(this.draft()?.ingredients.map(i => i.itemId));
    return this.items().filter(item => !included.has(item.id) && !this.unavailable().has(item.id)
      && normalize(item.name).includes(term));
  });

  ngOnInit() {
    this.load();
  }

  load() {
    this.state.set('loading');
    this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: items => {
        this.items.set(items);
        this.state.set('ready');
      },
      error: (e: HttpErrorResponse) => this.state.set(e.status === 401 ? 'unauthorized' : 'error'),
    });
  }

  show(item: Product) {
    const previous = this.selected();
    if (previous) this.history.push(previous);
    this.selected.set(item);
    this.openPanel();
  }

  back() {
    this.selected.set(this.history.pop() ?? null);
    this.openPanel();
  }

  create(kind: ProductKind, ingredient?: Product) {
    this.selected.set(null);
    this.history = [];
    this.edit({ name: '', kind, notes: null, ingredients: [] });
    if (ingredient) this.addIngredient(ingredient);
  }

  edit(item: ProductFields) {
    const { name, notes, kind, ingredients } = item;
    this.draft.set({ name, notes, kind, ingredients: ingredients.map(i => ({ ...i })) });
    this.original = JSON.stringify(this.draft());
    this.ingredientQuery.set('');
    this.openPanel();
  }

  private openPanel() {
    this.confirmingDelete = false;
    this.error.set('');
    this.cdr.detectChanges();
    const dialog = this.panel.nativeElement;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>('.body')?.scrollTo(0, 0);
    dialog.querySelector<HTMLElement>(this.draft() ? '[name=name]' : '#item-title')?.focus();
  }

  private get dirty() {
    return !!this.draft() && this.original !== JSON.stringify(this.draft());
  }

  @HostListener('window:beforeunload', ['$event'])
  beforeUnload(event: BeforeUnloadEvent) {
    if (this.dirty || this.busy()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  canDeactivate() {
    return !this.busy() && (!this.dirty || window.confirm('Выйти без сохранения изменений?'));
  }

  cancel() {
    if (!this.canDeactivate()) return;
    if (this.selected() && (this.draft() || this.confirmingDelete)) {
      this.draft.set(null);
      this.openPanel();
    } else {
      this.close();
    }
  }

  private close() {
    this.panel.nativeElement.close();
    this.draft.set(null);
    this.selected.set(null);
    this.history = [];
    this.confirmingDelete = false;
    this.error.set('');
  }

  addIngredient(item: Product) {
    const draft = this.draft();
    if (!draft || draft.kind !== 'recipe' || draft.ingredients.length >= this.maxIngredients ||
        this.unavailable().has(item.id) || draft.ingredients.some(i => i.itemId === item.id)) return;
    this.draft.set({ ...draft, ingredients: [...draft.ingredients, { itemId: item.id, amount: null }] });
    this.ingredientQuery.set('');
    this.error.set('');
  }

  removeIngredient(itemId: string) {
    this.draft.update(d => d && ({ ...d, ingredients: d.ingredients.filter(i => i.itemId !== itemId) }));
  }

  quickAdd() {
    if (!this.canCreateProduct() || this.busy()) return;
    this.persist({ name: this.ingredientQuery().trim(), kind: 'product', notes: null, ingredients: [] }, true);
  }

  save() {
    const draft = this.draft();
    if (!draft || this.busy()) return;
    if (!draft.name.trim()) return this.error.set('Введите название.');
    if (draft.kind === 'recipe' && !draft.ingredients.length) {
      return this.error.set('Добавьте в состав хотя бы один продукт или рецепт.');
    }
    this.persist({
      ...draft, name: draft.name.trim(), notes: draft.notes?.trim() || null,
      ingredients: draft.ingredients.map(i => ({ itemId: i.itemId, amount: i.amount?.trim() || null })),
    });
  }

  private persist(value: ProductFields, quick = false) {
    const id = quick ? undefined : this.selected()?.id;
    this.error.set('');
    this.busy.set(true);
    this.api.save(value, id).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: item => {
        this.items.update(items => [item, ...items.filter(i => i.id !== item.id)]);
        if (quick) {
          this.addIngredient(item);
          return;
        }
        if (this.scope() !== 'all') this.scope.set(item.kind);
        this.query.set('');
        this.close();
        this.toast.success(item.kind === 'recipe' ? 'Рецепт сохранён' : 'Продукт сохранён');
      },
      error: (e: HttpErrorResponse) => this.reportError(e, 'Не удалось сохранить. Попробуйте ещё раз.'),
    });
  }

  remove(item: Product) {
    if (this.busy() || this.usedBy().has(item.id)) return;
    this.error.set('');
    this.busy.set(true);
    this.api.delete(item.id).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: () => {
        this.items.update(items => items.filter(i => i.id !== item.id));
        this.close();
        this.toast.success(item.kind === 'recipe' ? 'Рецепт удалён' : 'Продукт удалён');
      },
      error: (e: HttpErrorResponse) => this.reportError(e, 'Не удалось удалить. Попробуйте ещё раз.'),
    });
  }

  private reportError(e: HttpErrorResponse, fallback: string) {
    if (e.status === 401) this.error.set('Сессия истекла. Войдите в аккаунт снова.');
    else if (e.status === 404) this.error.set('Запись уже удалена. Обновите страницу.');
    else if (e.status === 400 || e.status === 409) this.error.set(e.error?.detail || fallback);
    else this.error.set(fallback);
  }
}
