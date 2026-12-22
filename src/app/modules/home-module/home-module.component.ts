import { Component, OnInit } from '@angular/core';
import { take } from 'rxjs';
import { HomeFacadeService } from './services/home-facade.service';
import { HomeRealtimeService } from './services/home-realtime.service';

@Component({
  selector: 'app-home-module',
  providers: [HomeFacadeService, HomeRealtimeService],
  templateUrl: './home-module.component.html',
  styleUrl: './home-module.component.scss',
})
export class HomeModuleComponent implements OnInit {
  constructor(readonly facade: HomeFacadeService) {
  }

  ngOnInit(): void {
    this.facade.load()
      .pipe(take(1))
      .subscribe();
  }
}
