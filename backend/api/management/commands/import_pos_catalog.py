"""
Load the client's price list (catalog_seed/pos_catalog.csv) into the unified catalog.

    python manage.py import_pos_catalog --dry-run      # preview, writes nothing
    python manage.py import_pos_catalog                # apply
    python manage.py import_pos_catalog --prune        # also hide items that are NOT in the list

The CSV is made from the client's Excel file by scripts/xlsx_to_catalog_csv.py.
Safe to run again and again: items are matched by (name, type), so nothing is duplicated.

What it does for every row (business, category, name, price):
  * creates the Category / Item if they do not exist yet,
  * moves the item into the category from the list (fixes the old importer lumping
    "F/S WASH", "NIGHT CREAM", "HAIR CARE", "SALON PRODUCTS" and most spa categories together),
  * updates the price - on the item itself when only this business sells it,
    otherwise as this business's own price override,
  * makes sure the business can sell it (BusinessItem.is_available = True).
Items are never deleted, so old receipts keep working.
"""
import csv
from collections import Counter
from decimal import Decimal
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from api.business.models import Business
from api.catalog.models import BusinessItem, Category, Item

# slug -> (business name if it has to be created, item type, unit, tracks stock on NEW items)
BUSINESSES = {
    'vss':      ('Villareal Spa Services', 'SERVICE', 'session', False),
    'vreal':    ('VReal Products',         'PRODUCT', 'pc',      True),    # same as the old importer
    'bb':       ('BB Retail',              'PRODUCT', 'pc',      False),   # bakery: sell first, track stock later
    'panganan': ('Panganan Menu',          'SERVICE', 'order',   False),
    'kb':       ('KB Items',               'PRODUCT', 'pc',      False),
    'autospa':  ('Auto Spa Services',      'SERVICE', 'service', False),
}
DEFAULT_FILE = Path(__file__).resolve().parents[3] / 'catalog_seed' / 'pos_catalog.csv'


class Command(BaseCommand):
    help = 'Import / update the POS price list (services and products) from catalog_seed/pos_catalog.csv'

    def add_arguments(self, parser):
        parser.add_argument('file_path', nargs='?', default=str(DEFAULT_FILE))
        parser.add_argument('--dry-run', action='store_true', help='Show what would change, write nothing.')
        parser.add_argument('--prune', action='store_true',
                            help='Also make items of these businesses that are NOT in the list unavailable.')
        parser.add_argument('--business', help='Only this business slug (vss, vreal, bb, panganan).')

    def handle(self, *args, **options):
        path = Path(options['file_path'])
        if not path.exists():
            raise CommandError(f'File not found: {path}\nRun scripts/xlsx_to_catalog_csv.py first.')
        with open(path, newline='', encoding='utf-8-sig') as fh:
            rows = list(csv.DictReader(fh))
        if options['business']:
            rows = [r for r in rows if r['business'] == options['business']]
        if not rows:
            raise CommandError('No rows to import.')
        unknown = {r['business'] for r in rows} - set(BUSINESSES)
        if unknown:
            raise CommandError(f'Unknown business slug(s) in the file: {", ".join(sorted(unknown))}')

        stats = Counter()
        with transaction.atomic():
            self._import(rows, options['prune'], stats)
            if options['dry_run']:
                transaction.set_rollback(True)

        label = 'WOULD ' if options['dry_run'] else ''
        self.stdout.write('')
        self.stdout.write(self.style.SUCCESS(f'{"DRY RUN - nothing was saved. " if options["dry_run"] else ""}Done.'))
        for key, text in (
            ('created', 'new items'), ('price', 'prices updated'), ('moved', 'items moved to the right category'),
            ('linked', 'items made available to their business'), ('override', 'business-specific prices'),
            ('reactivated', 'items re-activated'), ('pruned', 'items hidden (not in the list)'),
            ('same', 'rows already up to date'),
        ):
            self.stdout.write(f'  {label}{text}: {stats[key]}')

    # ------------------------------------------------------------------ core
    def _import(self, rows, prune, stats):
        by_business = {}
        for r in rows:
            by_business.setdefault(r['business'], []).append(r)

        for slug, items in by_business.items():
            name, kind, unit, tracks = BUSINESSES[slug]
            business, created = Business.objects.get_or_create(slug=slug, defaults={'name': name})
            if created:
                self.stdout.write(self.style.WARNING(
                    f'Business "{slug}" did not exist - created it. Give it a branch and users before selling.'))
            self.stdout.write(f'\n{slug}: {len(items)} rows')
            wanted = set()

            for r in items:
                item_name, price = r['name'].strip(), Decimal(r['price'])
                category, _ = Category.objects.get_or_create(
                    name=r['category'].strip(), kind=kind, defaults={'is_active': True})
                wanted.add((item_name.upper(), kind))
                changed = False

                item = Item.objects.filter(name=item_name, item_type=kind).first()
                if item is None:
                    item = Item.objects.create(
                        name=item_name, item_type=kind, category=category, selling_price=price,
                        cost_price=0, tracks_stock=tracks, unit=unit, is_active=True)
                    shared = False
                    stats['created'] += 1
                    changed = True
                else:
                    shared = BusinessItem.all_objects.filter(item=item).exclude(business=business).exists()
                    update = []
                    if item.category_id != category.id and not shared:
                        item.category = category
                        update.append('category')
                        stats['moved'] += 1
                    if not shared and item.selling_price != price:
                        item.selling_price = price
                        update.append('selling_price')
                        stats['price'] += 1
                    if not item.is_active:
                        item.is_active = True
                        update.append('is_active')
                        stats['reactivated'] += 1
                    if update:
                        item.save(update_fields=update + ['updated_at'])
                        changed = True

                link, link_created = BusinessItem.all_objects.get_or_create(
                    business=business, item=item, defaults={'is_available': True})
                link_update = []
                if link_created:
                    stats['linked'] += 1
                    changed = True
                elif not link.is_available:
                    link.is_available = True
                    link_update.append('is_available')
                    stats['linked'] += 1
                    changed = True
                override = price if (shared and item.selling_price != price) else None
                if link.price_override != override:
                    link.price_override = override
                    link_update.append('price_override')
                    if override is not None:
                        stats['override'] += 1
                    changed = True
                if link_update:
                    link.save(update_fields=link_update)
                if not changed:
                    stats['same'] += 1

            if prune:
                stale = [
                    link for link in BusinessItem.all_objects.filter(business=business, is_available=True)
                    .select_related('item')
                    if (link.item.name.upper(), link.item.item_type) not in wanted
                ]
                for link in stale:
                    link.is_available = False
                    link.save(update_fields=['is_available'])
                    stats['pruned'] += 1
                if stale:
                    self.stdout.write(f'  hid {len(stale)} item(s) not in the list, e.g. '
                                      + ', '.join(l.item.name for l in stale[:5]))
