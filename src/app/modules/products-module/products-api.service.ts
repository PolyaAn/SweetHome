import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../../environments/environment';

export type ProductKind = 'product' | 'recipe';

export interface Ingredient {
  itemId: string;
  amount: string | null;
}

export interface ProductFields {
  kind: ProductKind;
  name: string;
  notes: string | null;
  ingredients: Ingredient[];
}

export interface Product extends ProductFields {
  id: string;
}

@Injectable({ providedIn: 'root' })
export class ProductsApiService {
  private readonly http = inject(HttpClient);
  private readonly url = environment.apiHost + '/api/v1/products';
  private readonly options = { withCredentials: true };

  list() {
    return this.http.get<Product[]>(this.url, this.options);
  }

  save(value: ProductFields, id?: string) {
    return id
      ? this.http.put<Product>(this.url + '/' + encodeURIComponent(id), value, this.options)
      : this.http.post<Product>(this.url, value, this.options);
  }

  delete(id: string) {
    return this.http.delete<void>(this.url + '/' + encodeURIComponent(id), this.options);
  }
}
