"""Independent answer key. Reads CSV only, never imports the page or its builder."""
import argparse
import csv
import json
import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import TypedDict

BASE = Path(__file__).resolve().parents[1] / 'inputs' / 'orders.csv'
HEADER = ['订单号', '日期', '区域', '品类', '商品', '件数', '成交单价_分', '单位成本_分']
LATEST = '2026-11-16'
PRODUCTS = {'家具': ('折叠桌', '月亮椅'), '照明': ('营地灯', '头灯'), '炊具': ('手冲壶', '双耳锅')}
# Keys are referenced by checklist.md. Empty strings mean no restriction.
CASES = {
    'A': (LATEST, '', ''), 'B': (LATEST, '西南', '折叠桌'),
    'C': (LATEST, '西南', '头灯'), 'D': (LATEST, '华北', '双耳锅'),
    'E': ('2026-10-05', '华南', '照明'), 'F': ('2026-11-02', '华东', '月亮椅'),
    'G': (LATEST, '华南', '双耳锅'), 'H': (LATEST, '华东', ''),
    'I': ('2026-10-19', '', '家具'), 'J': (LATEST, '华北', '折叠桌'),
}


def read_table(path):
    table = {}
    exposure = 0
    with path.open(newline='', encoding='utf-8-sig') as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader, None) != HEADER:
            raise ValueError('表头或列数不符：' + str(path))
        for values in reader:
            if len(values) != len(HEADER) or values[0] in table:
                raise ValueError(f'第 {reader.line_num} 行缺列、多列或重复订单号')
            order, day, region, category, product, *numbers = values
            if not re.fullmatch(r'SF[0-9]{5}', order):
                raise ValueError(f'第 {reader.line_num} 行订单号无效')
            if not (re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', day)
                    and date(2026, 9, 21) <= date.fromisoformat(day) <= date(2026, 11, 29)):
                raise ValueError(f'{order} 日期不在样本日历内')
            if region not in ('华东', '华南', '华北', '西南') or product not in PRODUCTS.get(category, ()):
                raise ValueError(f'{order} 区域或商品分类无效')
            if not all(re.fullmatch(r'[0-9]+', n) for n in numbers):
                raise ValueError(f'{order} 件数与单价须为非负整数')
            qty, price, cost = map(int, numbers)
            exposure += qty * max(price, cost)
            if not 1 <= qty < 2**53 or exposure * 10000 >= 2**53:
                raise ValueError(f'{order} 件数无效或超出精确计算范围')
            table[order] = values
    if not table:
        raise ValueError('表中没有订单，不能判定一致或生成答案')
    return table


def rate(now, previous):
    if not previous:
        return None
    raw = Decimal(100 * (now - previous)) / previous
    return format(raw.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) or Decimal('0.00'), 'f')


class Totals(TypedDict):
    count: int
    sales: int
    cost: int
    profit: int
    average: int | None


def totals(items) -> Totals:
    sales = sum(row['sales'] for row in items)
    cost = sum(row['cost'] for row in items)
    average = int((Decimal(sales) / len(items)).to_integral_value(rounding=ROUND_HALF_UP)) if items else None
    return Totals(count=len(items), sales=sales, cost=cost, profit=sales - cost, average=average)


def groups(items, field):
    amounts = defaultdict(int)
    for row in items:
        amounts[row[field]] += row['sales']
    return dict(sorted(amounts.items(), key=lambda kv: -kv[1]))


def contribution(today, before, delta):
    if not delta:
        return {}
    diffs = defaultdict(int)
    for batch, factor in ((today, 1), (before, -1)):
        for row in batch:
            diffs[row['region'] + ' · ' + row['product']] += factor * row['sales']
    extreme = (max if delta > 0 else min)(diffs.values())
    return {key: value for key, value in diffs.items() if value == extreme}


def compute(rows, first, region, item, detail):
    begin = date.fromisoformat(first)
    separation = timedelta(weeks=2)
    daily = defaultdict(list)
    for row in rows:
        if region and row['region'] != region:
            continue
        if item and item not in (row['category'], row['product']):
            continue
        daily[row['day']].append(row)
    # The two totals are computed from independent date ranges, not chart positions.
    def window(start):
        return sorted((r for d, orders in daily.items() if start <= d < start + separation
                       for r in orders), key=lambda r: (r['day'], r['id']), reverse=True)

    here = window(begin)
    current, prior = totals(here), totals(window(begin - separation))
    alerts: dict[str, str | None] = {}
    comparisons: list[dict[str, object]] = []
    result: dict[str, object] = {
        'first': first, 'region': region, 'item': item, 'current': current, 'previous': prior,
        'growth': rate(current['sales'], prior['sales']), 'alerts': alerts,
        'product': groups(here, 'product'), 'area': groups(here, 'region'),
    }
    if detail:
        result['days'] = comparisons
        result['ids'] = [r['id'] for r in here]
    elif first == LATEST and not region and not item:
        result['alertDetails'] = comparisons
    for i in range(separation.days):
        day = begin + timedelta(days=i)
        before = day - separation
        left, right = daily[day], daily[before]
        a, b = totals(left), totals(right)
        diff = a['sales'] - b['sales']
        change = rate(a['sales'], b['sales'])
        if b['sales'] and abs(Decimal(diff) / b['sales']) >= Decimal('0.5'):
            alerts[day.isoformat()] = change
        if detail or ('alertDetails' in result and day.isoformat() in alerts):
            pair: dict[str, object] = {
                'date': day.isoformat(), 'prior': before.isoformat(), 'a': a, 'b': b,
                'growth': change, 'driver': contribution(left, right, diff),
            }
            if detail:
                pair['ids'] = sorted((r['id'] for r in left), reverse=True)
            comparisons.append(pair)
    return result


def answers(table, detail):
    data = []
    for order, day, region, category, product, qty, unit, cost in table.values():
        data.append(dict(id=order, day=date.fromisoformat(day), region=region, category=category,
                         product=product, sales=int(qty) * int(unit), cost=int(qty) * int(cost)))
    return {key: compute(data, *args, detail) for key, args in CASES.items()}


def compare(expected, exported):
    mismatch = [key for key in expected.keys() | exported.keys() if expected.get(key) != exported.get(key)]
    if mismatch:
        raise ValueError(f'导出存在 {len(mismatch)} 条缺失、多余或字段不同的订单，如 {sorted(mismatch)[:5]}')


def main():
    parser = argparse.ArgumentParser(description='独立核对原始订单、生成改价副本或复算对照值。金额为整数分。')
    parser.add_argument('source', type=Path, nargs='?', default=BASE)
    group = parser.add_mutually_exclusive_group()
    group.add_argument('--export', type=Path, help='逐单比较浏览器导出的八列 CSV')
    group.add_argument('--raise-price', nargs=2, metavar=('ID', 'NEW_CSV'), help='单价增加 100 分，写入新副本')
    parser.add_argument('--detail', action='store_true', help='附两期逐日对照、贡献及订单号')
    parser.add_argument('--out', type=Path, help='复算答案写入新 JSON 文件，默认输出到终端')
    args = parser.parse_args()
    if (args.export or args.raise_price) and (args.out or args.detail):
        parser.error('--out 和 --detail 只用于复算，不能与导出对照或改价合用')
    table = read_table(args.source)
    if args.export:
        compare(table, read_table(args.export))
        print(f'一致：{len(table)} 笔，全部八列')
    elif args.raise_price:
        key, filename = args.raise_price
        if key not in table:
            parser.error('原表中没有该订单号')
        original = int(table[key][6])
        table[key][6] = str(original + 100)
        with Path(filename).open('x', encoding='utf-8', newline='') as stream:
            writer = csv.writer(stream, lineterminator='\n')
            writer.writerow(HEADER)
            writer.writerows(table.values())
        print(f'{key} 单价 {original} → {original + 100} 分，{table[key][5]} 件')
    else:
        text = json.dumps(answers(table, args.detail), ensure_ascii=False, indent=2)
        if args.out:
            with args.out.open('x', encoding='utf-8', newline='') as stream:
                stream.write(text + '\n')
        else:
            print(text)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, csv.Error, OSError) as error:
        raise SystemExit(f'核对失败：{error}') from None
