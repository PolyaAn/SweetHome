import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ToastService } from '../../shared/services/toast.service';
import { Product, ProductsApiService } from './products-api.service';
import { ProductsComponent } from './products.component';

function item(id: string, name: string, ...ids: string[]): Product {
  return {
    id, name, notes: null, kind: ids.length ? 'recipe' : 'product',
    ingredients: ids.map(itemId => ({ itemId, amount: null })),
  };
}

describe('Products and recipes', () => {
  let api: jasmine.SpyObj<ProductsApiService>;
  let fixture: ComponentFixture<ProductsComponent>;
  let component: ProductsComponent;
  const tomato = item('1', 'Томаты');
  const sauce = item('2', 'Соус', tomato.id);
  const pasta = item('3', 'Паста', sauce.id);
  const lunch = item('4', 'Обед', pasta.id);
  const pizza = item('5', 'Пицца', sauce.id);
  const cheese = item('6', 'Сыр');

  beforeEach(async () => {
    api = jasmine.createSpyObj<ProductsApiService>('ProductsApiService', ['list', 'save', 'delete']);
    api.list.and.returnValue(of([tomato, sauce, pasta, lunch, pizza, cheese]));
    await TestBed.configureTestingModule({
      imports: [ProductsComponent],
      providers: [
        { provide: ProductsApiService, useValue: api },
        { provide: ToastService, useValue: { success: jasmine.createSpy() } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(ProductsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('excludes chosen ingredients and recipes that would introduce a direct or indirect cycle', () => {
    component.show(sauce);
    component.edit(sauce);
    expect(component.options()).toEqual([cheese]);
    component.addIngredient(lunch);
    component.addIngredient(tomato);
    expect(component.draft()!.ingredients).toEqual(sauce.ingredients);
  });

  it('shows renamed ingredients in all parent recipes and protects them from deletion', () => {
    component.show(sauce);
    component.remove(sauce);
    expect(api.delete).not.toHaveBeenCalled();
    component.edit(sauce);
    component.draft()!.name = 'Маринара';
    api.save.and.returnValue(of({ ...sauce, name: 'Маринара' }));
    component.save();
    component.query.set('МАРИНАРА');
    expect(component.visible().map(i => i.id)).toEqual([sauce.id, pasta.id, pizza.id]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Соус');
  });

  it('retains the recipe while creating a missing product and after a failed save', () => {
    component.create('recipe', sauce);
    component.draft()!.name = 'Лазанья';
    component.draft()!.ingredients[0].amount = '50 мл';
    component.ingredientQuery.set('Мука');
    api.save.and.returnValue(of(item('7', 'Мука')));
    component.quickAdd();
    api.save.and.returnValue(throwError(() => ({ status: 400, error: { detail: 'Проверьте состав' } })));
    component.save();
    expect(component.error()).toBe('Проверьте состав');
    expect(component.draft()!.name).toBe('Лазанья');
    expect(component.draft()!.ingredients).toEqual([
      { itemId: sauce.id, amount: '50 мл' }, { itemId: '7', amount: null },
    ]);
  });
});
