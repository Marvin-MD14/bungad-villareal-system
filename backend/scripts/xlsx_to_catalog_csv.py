#!/usr/bin/env python3
"""
Turn the client's POS price-list workbook into one clean CSV the importer can load.

    pip install openpyxl                      # only needed for this conversion step
    python scripts/xlsx_to_catalog_csv.py "POS SERVICES AND PRODUCT LIST.xlsx"

Writes (next to manage.py):
    catalog_seed/pos_catalog.csv    business,category,name,price
    catalog_seed/import_notes.txt   everything the client still has to confirm

Sheets understood: VSS SERVICES, VREAL PRODUCT, BB PRODUCT, PANGANAN MENU
(KB and AUTOSPA are empty in the current workbook and are skipped).
Nothing is written to the database here - review the two files first.
"""
import collections
import csv
import re
import sys
from pathlib import Path

import openpyxl

HERE = Path(__file__).resolve().parent.parent
OUT_DIR = HERE / 'catalog_seed'

# Obvious spelling slips in the category column (item names are NOT touched,
# so they keep matching items that were imported earlier).
CATEGORY_FIXES = {
    'LASER THREATMENT': 'LASER TREATMENT',
    'LASER TREAMENT': 'LASER TREATMENT',
    'FACIAL TREAMENT': 'FACIAL TREATMENT',
}
# Keep the label the old VReal importer already used so existing items stay in it.
VREAL_LABELS = {'GLUTA': 'Glutathione'}

notes = []          # lines for import_notes.txt
rows = []           # (business, category, name, price)


def clean(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip()


def to_price(value):
    """Number or text such as '₱330.00' -> float, otherwise None."""
    if isinstance(value, (int, float)):
        return float(value)
    m = re.search(r'\d[\d,]*\.?\d*', str(value or ''))
    return float(m.group(0).replace(',', '')) if m else None


def pretty(label, spaced_slash=False):
    text = label.title()
    text = re.sub(r'\bHifu\b', 'HIFU', text)
    if spaced_slash:
        text = re.sub(r'\s*/\s*', ' / ', text)
    return text


def find_sheet(wb, wanted):
    for ws in wb.worksheets:
        if ws.title.strip().upper() == wanted:
            return ws
    return None


def add(business, category, name, price, sheet_label, seen):
    name = clean(name)
    if not name:
        return
    if price is None:
        notes.append(f'[{sheet_label}] "{name}" has NO PRICE in the workbook - skipped. Please send the price.')
        return
    key = (business, name.upper())
    if key in seen:
        first_cat, first_price = seen[key]
        if abs(first_price - price) > 0.001:
            notes.append(
                f'[{sheet_label}] "{name}" appears twice with different prices '
                f'({first_price:g} in {first_cat} vs {price:g} in {category}). Kept {first_price:g}. Which one is right?')
        return
    seen[key] = (category, price)
    rows.append((business, category, name, price))


def read_categorised(ws, business, label_fn, sheet_label):
    """CATEGORY | NAME | PRICE sheets where the category is only filled on its first row."""
    seen, category = {}, None
    for r in ws.iter_rows(min_row=2, values_only=True):
        c, n, p = (list(r) + [None] * 3)[:3]
        if clean(c):
            category = clean(c).upper()
        if not clean(n):
            continue
        raw = category or 'OTHERS'
        fixed = CATEGORY_FIXES.get(raw, raw)
        if fixed != raw and (sheet_label, raw) not in {(s, x) for s, x, _ in notes_renames}:
            notes_renames.append((sheet_label, raw, fixed))
        add(business, label_fn(fixed), n, to_price(p), sheet_label, seen)


notes_renames = []


def read_bb(ws):
    seen = {}
    for r in ws.iter_rows(min_row=2, values_only=True):
        r = list(r) + [None] * 5
        for n, p in ((r[0], r[1]), (r[3], r[4])):      # two side-by-side blocks
            add('bb', 'BB Products', n, to_price(p), 'BB PRODUCT', seen)


def read_panganan(ws):
    """Main menu (two blocks), then UOTD / MERIENDA sections whose rows are just
    'SINGLE ORDER', 'CUSTOMER', 'STAFF' - so they get the section as a prefix."""
    seen, section, blank_after_section = {}, None, False
    for r in ws.iter_rows(min_row=1, values_only=True):
        n, p = (list(r) + [None] * 2)[:2]
        n = clean(n)
        if not n:
            if section == 'MERIENDA':
                blank_after_section = True
            continue
        if n.upper() == 'MENU' and clean(p).upper() == 'PRICE':      # repeated header row
            section = None
            continue
        if to_price(p) is None:                                       # section title
            section = n.rstrip(':').strip().upper()
            blank_after_section = False
            continue
        if section == 'MERIENDA' and blank_after_section:             # staff meals block
            section = 'STAFF'
            blank_after_section = False
        if section in ('UOTD: MEAT', 'UOTD: VEGETABLE', 'MERIENDA'):
            name = f'{section.title().replace("Uotd", "UOTD")} - {n}'.upper()
        else:
            name = n
        add('panganan', 'Panganan Menu', name, to_price(p), 'PANGANAN MENU', seen)


def main(path):
    wb = openpyxl.load_workbook(path, data_only=True)

    ws = find_sheet(wb, 'VSS SERVICES')
    if ws:
        read_categorised(ws, 'vss', lambda c: pretty(c, spaced_slash=True), 'VSS SERVICES')
    ws = find_sheet(wb, 'VREAL PRODUCT')
    if ws:
        read_categorised(ws, 'vreal', lambda c: VREAL_LABELS.get(c, pretty(c)), 'VREAL PRODUCT')
    ws = find_sheet(wb, 'BB PRODUCT')
    if ws:
        read_bb(ws)
    ws = find_sheet(wb, 'PANGANAN MENU')
    if ws:
        read_panganan(ws)
    for empty in ('KB', 'AUTOSPA'):
        sheet = find_sheet(wb, empty)
        if sheet is not None and not any(c.value for row in sheet.iter_rows() for c in row):
            notes.append(f'[{empty}] sheet is empty - nothing to import yet.')

    OUT_DIR.mkdir(exist_ok=True)
    with open(OUT_DIR / 'pos_catalog.csv', 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh, lineterminator='\n')
        w.writerow(['business', 'category', 'name', 'price'])
        for business, category, name, price in rows:
            w.writerow([business, category, name, f'{price:g}' if price == int(price) else f'{price:.2f}'])

    counts = collections.Counter(b for b, *_ in rows)
    lines = ['POS catalog import notes', '=' * 24, '', 'Rows written per business:']
    lines += [f'  {b:10s} {n}' for b, n in sorted(counts.items())]
    if notes_renames:
        lines += ['', 'Category spelling fixed (names of items are never changed):']
        lines += [f'  [{s}] {a}  ->  {b}' for s, a, b in notes_renames]
    lines += ['', 'To confirm with the client:'] + ([f'  - {n}' for n in notes] or ['  (nothing)'])
    (OUT_DIR / 'import_notes.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print('\n'.join(lines))


if __name__ == '__main__':
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(sys.argv[1])
