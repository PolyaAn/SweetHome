import { NgModule } from '@angular/core';
import { Route, RouterModule, Routes } from '@angular/router';
import { MainMenuComponent } from "./components/main-menu/main-menu.component";
import { LoginComponent } from "./modules/auth/login/login.component";
import { RegisterComponent } from "./modules/auth/register/register.component";
import type { BooksComponent } from './modules/books-module/books.component';
import type { CoinsComponent } from './modules/coins-module/coins.component';
import type { ProductsComponent } from './modules/products-module/products.component';
import type { TripsComponent } from './modules/trips-module/trips.component';

const tripsRoute: Route = {
  loadComponent: () => import('./modules/trips-module/trips.component').then(m => m.TripsComponent),
  data: { title: 'Путешествия', activitySection: 'trips' },
  canDeactivate: [(component: TripsComponent) => component.canDeactivate()],
};

const routes: Routes = [
  { path: 'trips', ...tripsRoute },
  { path: 'trips/:city', ...tripsRoute },
  {
    path: 'products',
    loadComponent: () => import('./modules/products-module/products.component').then(m => m.ProductsComponent),
    data: { title: 'Продукты', activitySection: 'products' },
    canDeactivate: [(component: ProductsComponent) => component.canDeactivate()],
  },
  {
    path: 'coins',
    loadComponent: () => import('./modules/coins-module/coins.component').then(m => m.CoinsComponent),
    data: { title: 'Монеты', activitySection: 'coins' },
    canDeactivate: [(component: CoinsComponent) => component.canDeactivate()],
  },
  {
    path: 'books',
    loadComponent: () => import('./modules/books-module/books.component').then(m => m.BooksComponent),
    data: { title: 'Книги', activitySection: 'books' },
    canDeactivate: [(component: BooksComponent) => component.canDeactivate()],
  },
  {
    path: 'main',
    component: MainMenuComponent,
    data: { activitySection: 'main' },
    // canActivate: [AuthGuard],
    // children: [
    //   {
    //     path: SalaryContractTabEnum.PAYOUTS,
    //     component: PayoutsListComponent,
    //     canActivate: [AuthGuard],
    //   },
    // ],
  },
  {
    path: 'login',
    component: LoginComponent,
    data: {
      title: 'Авторизация',
    },
  },
  {
    path: 'register',
    component: RegisterComponent,
    data: {
      title: 'Регистрация',
    },
  },
  {
    path: 'profile',
    loadComponent: () => import('./modules/auth/profile/profile.component').then(m => m.ProfileComponent),
    data: { title: 'Профиль', activitySection: 'profile' },
  },
  {
    path: 'movie',
    redirectTo: 'movies',
    pathMatch: 'full',
  },
  {
    path: 'movie/add',
    redirectTo: 'movies/create',
    pathMatch: 'full',
  },
  {
    path: 'movie/edit/:id',
    redirectTo: 'movies/:id/edit',
    pathMatch: 'full',
  },
  {
    path: 'movies',
    data: { activitySection: 'movies' },
    loadChildren: () =>
      import('./modules/movie-module/movie-module.module').then((m) => m.MovieModuleModule),
  },
  {
    path: 'health-module',
    data: { activitySection: 'health' },
    loadChildren: () =>
      import('./modules/health-module/health-module.module').then((m) => m.HealthModuleModule),
  },
  {
    path: 'home',
    data: { activitySection: 'home' },
    loadChildren: () =>
      import('./modules/home-module/home-module.module').then((m) => m.HomeModuleModule),
  },
  {
    path: 'wardrobe',
    data: { activitySection: 'wardrobe' },
    loadChildren: () =>
      import('./modules/wardrobe-module/wardrobe-module.module').then((m) => m.WardrobeModuleModule),
  },
  {
    path: 'finance',
    data: { activitySection: 'finance' },
    loadChildren: () =>
      import('./modules/finance-module/finance-module.module').then((m) => m.FinanceModuleModule),
  },
  {
    path: '**',
    redirectTo: 'main',
    pathMatch: 'full',
  },
];

@NgModule({
  imports: [RouterModule.forRoot(routes, {
    scrollPositionRestoration: 'enabled',
    // Отменённая навигация (например, «Выйти без сохранения?» → Отмена) восстанавливает историю браузера,
    // а не затирает предыдущую запись — иначе следующий «Назад» уводит из приложения.
    canceledNavigationResolution: 'computed',
  })],
  exports: [RouterModule],
})
export class AppRoutingModule {
}
