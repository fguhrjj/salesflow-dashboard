"""Validate the eight input columns and embed them in a standalone SalesFlow report."""
import argparse
import csv
import json
import re
from datetime import date
from pathlib import Path

FIELDS = ('订单号', '日期', '区域', '品类', '商品', '件数', '成交单价_分', '单位成本_分')
START = date(2026, 9, 21)
PERIOD = 14
DAY_COUNT = PERIOD * 5
REGIONS = ('华东', '华南', '华北', '西南')
CATALOG = {'家具': ('折叠桌', '月亮椅'), '炊具': ('手冲壶', '双耳锅'), '照明': ('营地灯', '头灯')}


def read_orders(path):
    rows = []
    ids = set()
    total = 0
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.reader(f, strict=True)
        if tuple(next(reader, [])) != FIELDS:
            raise ValueError('应仅包含八列原始输入，依次为：' + ','.join(FIELDS))
        for row in reader:
            if len(row) != len(FIELDS):
                raise ValueError(f'第 {reader.line_num} 行应有八列')
            order, day, region, category, product, *numbers = row
            if not re.fullmatch(r'SF[0-9]{5}', order) or order in ids:
                raise ValueError(f'第 {reader.line_num} 行订单号无效或重复')
            ids.add(order)
            if not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}', day):
                raise ValueError(f'{order} 日期格式应为 YYYY-MM-DD')
            offset = (date.fromisoformat(day) - START).days
            if not 0 <= offset < DAY_COUNT:
                raise ValueError(f'{order} 不在商流样本的 70 天范围内')
            # Constrain labels before they enter SVG, HTML and spreadsheet exports.
            if region not in REGIONS or product not in CATALOG.get(category, ()):
                raise ValueError(f'{order} 的区域或品类与商品组合不在字段字典内')
            if not all(re.fullmatch(r'[0-9]+', n) for n in numbers):
                raise ValueError(f'{order} 件数及分值应为整数')
            qty, unit, cost = map(int, numbers)
            total += qty * max(unit, cost)
            if not qty or qty > 2**53 - 1 or total * 10000 >= 2**53:
                raise ValueError(f'{order} 件数无效或超过看板安全计算范围')
            # A downloaded CSV must retain all eight field values, including zero padding.
            rows.append(row)
    if not rows:
        raise ValueError('没有订单数据')
    return rows


def build(source, target):
    payload = {'fields': FIELDS, 'start': START.isoformat(), 'dayCount': DAY_COUNT,
               'period': PERIOD, 'regions': REGIONS, 'catalog': CATALOG,
               'rows': read_orders(source)}
    here = Path(__file__).resolve().parent
    template = (here / 'shell.html').read_text(encoding='utf-8')
    parts = {
        '{{STYLES}}': (here / 'report.css').read_text(encoding='utf-8'),
        '{{ROWS}}': json.dumps(payload, ensure_ascii=False, separators=(',', ':')),
        '{{LOGIC}}': (here / 'report.js').read_text(encoding='utf-8'),
    }
    if any(template.count(key) != 1 for key in parts):
        raise ValueError('模板中的样式、数据与脚本插槽必须各出现一次')
    with target.open('x', encoding='utf-8', newline='') as out:
        at = 0
        for slot in re.finditer(r'\{\{(?:STYLES|ROWS|LOGIC)\}\}', template):
            out.write(template[at:slot.start()])
            out.write(parts[slot[0]])
            at = slot.end()
        out.write(template[at:])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='从商流八列合成订单生成独立 HTML，不覆盖现有文件')
    parser.add_argument('source', type=Path, help='原始订单 CSV')
    parser.add_argument('target', type=Path, help='新 HTML 路径')
    args = parser.parse_args()
    try:
        build(args.source, args.target)
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
