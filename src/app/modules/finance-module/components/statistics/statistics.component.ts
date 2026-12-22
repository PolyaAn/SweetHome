import { ChangeDetectionStrategy, Component, Input, OnChanges, SimpleChanges } from '@angular/core';
import { catchError, Observable, of, tap } from 'rxjs';
import { FinanceCategory, FinanceSeries, FinanceStatistics, FinanceSummary } from '../../models/finance.model';
import { FinanceApiService } from '../../services/finance-api.service';
import { formatMoney, monthTitle } from '../../utils/finance-format';

interface Breakdown {
  label: string;
  series: FinanceSeries;
  color?: string;
}

@Component({
  selector: 'app-finance-statistics',
  templateUrl: './statistics.component.html',
  styleUrl: './statistics.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceStatisticsComponent implements OnChanges {
  @Input({required: true}) summary!: FinanceSummary;
  @Input({required: true}) categories!: FinanceCategory[];
  readonly formatMoney = formatMoney;
  readonly monthTitle = monthTitle;
  data$!: Observable<FinanceStatistics | 'error'>;
  mode: 'tags' | 'categories' = 'tags';
  rows: Breakdown[] = [];
  months: {title: string; index: number}[] = [];
  monthIndex: number | null = null;
  selected: Breakdown | null = null;
  peak = 1;

  constructor(private api: FinanceApiService) {}

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['summary']) {
      this.load();
    }
  }

  load(): void {
    this.data$ = this.api.getStatistics(this.summary.month).pipe(
      tap(data => {
        this.months = data.months.map((month, index) => ({title: monthTitle(month), index})).reverse();
        this.group(data, this.mode);
      }),
      catchError(() => of('error' as const)),
    );
  }

  group(data: FinanceStatistics, mode: 'tags' | 'categories'): void {
    this.mode = mode;
    if (mode === 'tags') {
      this.rows = Object.entries(data.tags).map(([name, series]) => ({label: '#' + name, series}));
      if (data.untagged.total) {
        this.rows.push({label: 'Без тегов', series: data.untagged});
      }
    } else {
      this.rows = this.categories.flatMap(category => {
        const series = data.categories[category.code];
        return series ? [{label: category.name, series, color: category.color}] : [];
      });
    }
    this.rows = this.rows.filter(row => this.amount(row.series) > 0)
      .sort((a, b) => this.amount(b.series) - this.amount(a.series));
    this.select(data, null);
  }

  amount(series: FinanceSeries): number {
    return this.monthIndex === null ? series.total : series.amounts[this.monthIndex];
  }

  select(data: FinanceStatistics, row: Breakdown | null): void {
    this.selected = this.selected === row ? null : row;
    this.peak = Math.max(0.01, ...(this.selected?.series ?? data.overall).amounts);
  }
}
