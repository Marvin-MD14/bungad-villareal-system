"""Fire notifications when a real business event happens.

Hooks in here (not in views) so *every* creation path — API, admin, seed —
produces the same alert.

NOTE ON SENDER STRINGS
----------------------
Django resolves string senders with ``make_model_tuple``, which splits on
``.`` and expects exactly TWO parts: ``"<app_label>.<ModelName>"``. The
Python dotted path (``"api.loyalty.LoyaltyTransaction"``) has three parts
and raises::

    ValueError: Invalid model reference 'api.loyalty.LoyaltyTransaction'.
    String model references must be of the form 'app_label.ModelName'.

For a project laid out as ``api/<app>/models.py`` the app_label is the
sub-package name (``loyalty``, ``notifications``, ...), NOT ``api.loyalty``.
If a model lives directly in ``api/models.py`` the label is ``api``.
Importing the model directly (as done for ClientProfile / GiftCertificate
below) avoids the whole problem and is preferred when there is no
circular-import risk.
"""

from django.db.models.signals import post_save
from django.dispatch import receiver


# ---------------------------------------------------------------------------
# NEW CUSTOMER
# ---------------------------------------------------------------------------
@receiver(post_save, sender='api.ClientProfile', dispatch_uid='notify_new_customer')
def notify_new_customer(sender, instance, created, **kwargs):
    """A new customer row → alert every business the client belongs to."""
    if not created:
        return
    from api.notifications.models import Notification

    business = getattr(instance, 'business', None)
    if business is None:
        return
    name = getattr(instance, 'full_name', None) or 'New customer'
    Notification.notify(
        business=business,
        branch=getattr(instance, 'branch', None),
        kind='NEW_CUSTOMER',
        title=f'New customer: {name}',
        message='Open Clients to review their details.',
        payload={
            'client_id': instance.pk,
            'client_name': name,
            'phone': getattr(instance, 'phone', ''),
            'email': getattr(instance, 'email', ''),
        },
        audience_role='BUSINESS_MANAGER',
        url=f'/clients/{instance.pk}',
    )


# ---------------------------------------------------------------------------
# LOYALTY EARNED
# ---------------------------------------------------------------------------
# FIX: was sender='api.loyalty.LoyaltyTransaction' → 3 segments → crash.
# Correct form is '<app_label>.<Model>'. For api/loyalty/models.py the
# label is 'loyalty'. Verified with:
#   python manage.py shell -c "from django.apps import apps; print([a.label for a in apps.get_app_configs()])"
@receiver(post_save, sender='loyalty.LoyaltyTransaction',
          dispatch_uid='notify_loyalty_earned')
def notify_loyalty_earned(sender, instance, created, **kwargs):
    if not created or instance.entry_type != 'EARN':
        return
    from api.notifications.models import Notification

    customer = getattr(instance, 'customer', None)
    if customer is None:
        return
    Notification.notify(
        business=instance.business,
        branch=instance.branch,
        kind='NEW_REWARD',
        title=f'{customer.full_name} earned {instance.points} pts',
        message='Loyalty points added from a sale.',
        payload={
            'client_id': customer.pk,
            'points': str(instance.points),
            'balance_after': str(instance.balance_after),
        },
        audience_role='BUSINESS_MANAGER',
        url=f'/customers/{customer.pk}',
    )


# ---------------------------------------------------------------------------
# GIFT CERTIFICATE ISSUED
# ---------------------------------------------------------------------------
@receiver(post_save, sender='api.GiftCertificate',
          dispatch_uid='notify_gift_cert_issued')
def notify_gift_cert_issued(sender, instance, created, **kwargs):
    if not created:
        return
    from api.notifications.models import Notification

    business = getattr(instance, 'business', None)
    if business is None:
        return
    Notification.notify(
        business=business,
        branch=getattr(instance, 'branch', None),
        kind='NEW_GIFT_CERT',
        title=f'Gift certificate issued: {instance.code}',
        message=f'Value: {getattr(instance, "initial_value", "")}',
        payload={
            'gift_cert_id': instance.pk,
            'code': getattr(instance, 'code', ''),
            'value': str(getattr(instance, 'initial_value', '')),
        },
        audience_role='BUSINESS_MANAGER',
        url=f'/gift-certificates/{instance.pk}',
    )