import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdminMonitoringComponent } from './admin-monitoring.component';
import { environment } from '../../../../../environments/environment';

describe('AdminMonitoringComponent', () => {
  let fixture: ComponentFixture<AdminMonitoringComponent>;
  let http: HttpTestingController;
  const url = `${environment.apiHost}/api/Admin/Monitoring`;
  const overview = {
    day: '2026-01-10', updatedAt: '2026-01-10T12:00:00Z',
    dau: 0, mau: 0, activeToday: [], sections: [], errors: [],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [AdminMonitoringComponent, HttpClientTestingModule] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AdminMonitoringComponent);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  it('shows visits, distinct days and Moscow time for users active earlier in the month', () => {
    fixture.componentInstance.refresh();
    const response = {
      ...overview, mau: 1,
      activeMonth: [{
        id: 'alice', name: 'Alice', visits: 7, activeDays: 2, lastSeenAt: '2026-01-02T22:15:00Z',
        sections: [{ section: 'books', visits: 5 }, { section: 'main', visits: 2 }],
      }],
    };
    http.expectOne(url).flush(response);
    fixture.detectChanges();
    const row: HTMLDetailsElement = fixture.nativeElement.querySelector('.visitors details');
    const summary = row.querySelector('summary')!;
    expect(summary.textContent).toContain('Alice');
    expect(summary.textContent).toContain('03.01, 01:15 МСК');
    expect(summary.textContent).toContain('Визиты 7');
    expect(summary.textContent).toContain('Активных дней 2');
    summary.click();
    expect(row.open).toBeTrue();
    expect(row.querySelector('dt')!.textContent).toBe('Книги');
    expect(row.querySelector('dd')!.textContent).toBe('5');

    fixture.componentInstance.refresh();
    http.expectOne(url).flush(response);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('details').open).toBeTrue();
  });

  it('shows an empty state for a month with no visits', () => {
    fixture.componentInstance.refresh();
    http.expectOne(url).flush({ ...overview, activeMonth: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('За последние 30 дней посещений не было.');
    expect(fixture.nativeElement.querySelector('details')).toBeNull();
  });
});
