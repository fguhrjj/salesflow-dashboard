"""Reproduce the original synthetic CSV. This generator is for provenance, not grading."""
import argparse
import csv
from datetime import date, timedelta
from pathlib import Path

HEADER = ('订单号', '日期', '区域', '品类', '商品', '件数', '成交单价_分', '单位成本_分')
PRODUCTS = (
    ('家具', '折叠桌', 29800, 18900), ('家具', '月亮椅', 16800, 10700),
    ('照明', '营地灯', 13800, 8200), ('照明', '头灯', 8900, 4800),
    ('炊具', '手冲壶', 16500, 9200), ('炊具', '双耳锅', 22800, 14600),
)
MARKETS = ('华东',) * 4 + ('华南',) * 3 + ('华北',) * 2 + ('西南',)
VOLUME = (20, 23, 22, 26, 32, 39, 33, 23, 26, 25, 24, 31, 42, 37)


def generate():
    # The simulator advances the sequence only for fields actually drawn.
    state = 121

    def draw(n):
        nonlocal state
        state = (1664525 * state + 1013904223) % (2**32)
        return state * n // (2**32)

    sequence = 0
    for day in range(70):
        period, weekday = divmod(day, 14)
        orders = VOLUME[weekday] + 2 * period + draw(7) - 3
        if day == 61:
            orders += 30
        elif day == 65:
            orders = 13
        date_text = (date(2026, 9, 21) + timedelta(days=day)).isoformat()
        for _ in range(orders):
            region = MARKETS[draw(len(MARKETS))]
            category, product, price, cost = PRODUCTS[draw(len(PRODUCTS))]
            if ((region == '西南' and product == '折叠桌' and period == 3)
                    or (region == '华北' and product == '双耳锅' and period == 4)
                    or (region == '西南' and product == '头灯' and period > 2)):
                continue
            sequence += 1
            quantity = 1 if draw(5) else 2
            yield (f'SF{sequence:05d}', date_text, region, category, product,
                   quantity, price - draw(1500), cost + draw(400))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='复现商流原始订单表，输出到新文件')
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    with args.output.open('x', encoding='utf-8', newline='') as f:
        writer = csv.writer(f, lineterminator='\n')
        writer.writerow(HEADER)
        writer.writerows(generate())
