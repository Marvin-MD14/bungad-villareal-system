from datetime import timedelta
from django.db.models import Sum, Count, Q, F
from django.db.models.functions import TruncDate
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response
from rest_framework import status

from api.access.context import ensure_business_context
from api.permissions import RoleBasedPermission
from api.models import Transaction, Expense, Branch, RoomTable, Item
from api.catalog.models import InventoryLevel
from api.loyalty.models import LoyaltyTransaction


@api_view(['GET'])
@permission_classes([RoleBasedPermission])
def dashboard_metrics(request):
    """Real dashboard numbers computed from live data.

    All aggregates respect the active business / branch scope via the request
    context, so each role sees only what they can act on.
    """
    ensure_business_context(request)
    business = getattr(request, 'business', None)
    company_wide = getattr(request, 'company_wide', False)
    allowed_branches = getattr(request, 'allowed_branch_ids', []) or []
    now = timezone.now()
    today = now.date()
    month_start = today.replace(day=1)
    last_7 = now - timedelta(days=7)
    last_30 = now - timedelta(days=30)

    def scope(qs):
        """Apply the request's business + branch narrowing to any queryset."""
        if business is not None and not company_wide:
            if hasattr(qs.model, 'branch_id'):
                qs = qs.filter(branch__business=business)
            elif hasattr(qs.model, 'business_id'):
                qs = qs.filter(business=business)
        if allowed_branches and hasattr(qs.model, 'branch_id'):
            qs = qs.filter(branch_id__in=allowed_branches)
        return qs

    # --- Sales ---
    sales_qs = scope(Transaction.objects.filter(is_voided=False))
    today_sales = sales_qs.filter(created_at__date=today).aggregate(
        total=Sum('total_amount'))['total'] or 0
    month_sales = sales_qs.filter(created_at__date__gte=month_start).aggregate(
        total=Sum('total_amount'))['total'] or 0
    # Same-day average of the month so far (compare vs /day avg).
    days_elapsed = max((today - month_start).days + 1, 1)
    day_avg = (month_sales / days_elapsed) if month_sales else 0

    # --- Net profit (sales - expenses) ---
    month_expenses = scope(Expense.objects.filter(
        created_at__date__gte=month_start)).aggregate(total=Sum('amount'))['total'] or 0
    net_profit = month_sales - month_expenses

    # --- Occupied rooms / tables ---
    rooms_qs = scope(RoomTable.objects.filter(is_active=True))
    total_rooms = rooms_qs.count()
    occupied_rooms = rooms_qs.filter(status='OCCUPIED').count()

    # --- Low stock ---
    inv_qs = InventoryLevel.objects.all()
    if business is not None and not company_wide:
        inv_qs = inv_qs.filter(branch__business=business)
    if allowed_branches:
        inv_qs = inv_qs.filter(branch_id__in=allowed_branches)
    low_stock = inv_qs.filter(
        stock_qty__lte=F('reorder_point')).count()

    # --- Avg rating (if you have a feedback model; fallback placeholder) ---
    try:
        from api.models import CustomerFeedback
        rating_qs = CustomerFeedback.objects.all()
        if business is not None and not company_wide:
            rating_qs = rating_qs.filter(business=business)
        avg_rating = rating_qs.aggregate(avg=Sum('rating'))['avg']
        rating_count = rating_qs.count()
        avg_rating = round((avg_rating / rating_count), 1) if rating_count else 0
        feedback_count = rating_count
    except Exception:
        avg_rating = 0
        feedback_count = 0

    # --- Revenue vs expenses (last 7 days) ---
    rev_exp = []
    for i in range(6, -1, -1):
        day = today - timedelta(days=i)
        rev = sales_qs.filter(created_at__date=day).aggregate(
            t=Sum('total_amount'))['t'] or 0
        exp = scope(Expense.objects.filter(created_at__date=day)).aggregate(
            t=Sum('amount'))['t'] or 0
        rev_exp.append({
            'date': day.isoformat(),
            'label': day.strftime('%a'),
            'sales': float(rev),
            'expenses': float(exp),
        })

    # --- Payment methods (last 30 days) ---
    payments = (sales_qs.filter(created_at__gte=last_30)
                .values('payment_method__name')
                .annotate(total=Sum('total_amount'), count=Count('id'))
                .order_by('-total'))
    payment_methods = [
        {'name': p['payment_method__name'] or 'Unspecified',
         'total': float(p['total'] or 0),
         'count': p['count']}
        for p in payments
    ]

    # --- Top services / products (last 30 days) ---
    from api.models import TransactionItem
    top_items = (TransactionItem.objects
                 .filter(transaction__in=sales_qs.filter(created_at__gte=last_30))
                 .values('item__name', 'item__item_type')
                 .annotate(revenue=Sum('line_total'), qty=Sum('quantity'))
                 .order_by('-revenue')[:5])
    top_services = [t for t in top_items if t['item__item_type'] == 'SERVICE']
    top_products = [t for t in top_items if t['item__item_type'] == 'PRODUCT']

    # --- Today vs yesterday % change ---
    yesterday = today - timedelta(days=1)
    yest_sales = sales_qs.filter(created_at__date=yesterday).aggregate(
        t=Sum('total_amount'))['t'] or 0
    delta_pct = ((float(today_sales) - float(yest_sales)) / float(yest_sales) * 100
                 if yest_sales else 0)

    return Response({
        'today_sales': float(today_sales),
        'today_delta_pct': round(delta_pct, 1),
        'month_sales': float(month_sales),
        'month_day_avg': round(float(day_avg), 2),
        'net_profit': float(net_profit),
        'month_expenses': float(month_expenses),
        'occupied_rooms': occupied_rooms,
        'total_rooms': total_rooms,
        'occupancy_pct': round((occupied_rooms / total_rooms * 100), 1) if total_rooms else 0,
        'low_stock': low_stock,
        'avg_rating': avg_rating,
        'feedback_count': feedback_count,
        'revenue_vs_expenses': rev_exp,
        'payment_methods': payment_methods,
        'top_services': [
            {'name': t['item__name'], 'revenue': float(t['revenue'] or 0),
             'qty': t['qty']} for t in top_services
        ],
        'top_products': [
            {'name': t['item__name'], 'revenue': float(t['revenue'] or 0),
             'qty': t['qty']} for t in top_products
        ],
    })