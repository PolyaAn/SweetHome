// This file is required by karma.conf.js and loads recursively all the .spec and framework files

import 'zone.js/testing';
import { getTestBed } from '@angular/core/testing';
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting
} from '@angular/platform-browser-dynamic/testing';

// First, initialize the Angular testing environment.
getTestBed().initTestEnvironment(
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting(),
);

import './app/modules/home-module/components/scenarios/scenarios.component.spec';
import './app/modules/home-module/utils/home-widget-controls.spec';
import './app/modules/home-module/services/home-facade.service.spec';
import './app/modules/books-module/books.component.spec';
import './app/modules/products-module/products.component.spec';
import './app/modules/trips-module/trips.component.spec';
import './app/modules/auth/profile/admin-monitoring/admin-monitoring.component.spec';
