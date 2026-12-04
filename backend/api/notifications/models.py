"""In-app notification system for new customers, redemptions, and events.

Every notification is scoped to a business and optionally a branch, so the
badge count on the sidebar is always accurate for the active grant.
"""

from django.conf import settings
from django.db import models
from django.utils import timezone


class Notification(models.Model):
    """One bell-icon notification row.

    ``recipient`` is the specific user who should see it; ``audience_role`` lets
    us broadcast to every user holding a role in the business (e.g. all
    MANAGERS get "new customer" alerts) without fanning out rows per user.
    """

    KINDS = [
        ('NEW_CUSTOMER', 'New customer registered'),
        ('NEW_REWARD', 'Reward earned'),
        ('NEW_GIFT_CERT', 'Gift certificate issued'),
        ('LOW_STOCK', 'Low stock'),
        ('STAFFING', 'Staffing violation'),
        ('SYSTEM', 'System'),
    ]

    business = models.ForeignKey(
        'api.Business', on_delete=models.CASCADE, related_name='notifications',
    )
    branch = models.ForeignKey(
        'api.Branch', on_delete=models.CASCADE, null=True, blank=True,
        related_name='notifications',
    )
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE, null=True, blank=True,
        related_name='notifications',
        help_text='NULL = visible to every user with a grant for this business.',
    )
    audience_role = models.CharField(
        max_length=20, blank=True,
        help_text='Optional: only users with this role see it.',
    )
    kind = models.CharField(max_length=20, choices=KINDS, default='SYSTEM')
    title = models.CharField(max_length=200)
    message = models.TextField(blank=True)
    payload = models.JSONField(default=dict, blank=True)
    url = models.CharField(max_length=500, blank=True)
    is_read = models.BooleanField(default=False)
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        app_label = 'api'
        ordering = ['-created_at', '-id']
        indexes = [
            models.Index(fields=['business', 'is_read', 'created_at']),
            models.Index(fields=['recipient', 'is_read']),
        ]

    def __str__(self):
        return f'[{self.kind}] {self.title}'

    def mark_read(self):
        if not self.is_read:
            self.is_read = True
            self.read_at = timezone.now()
            self.save(update_fields=['is_read', 'read_at'])

    @classmethod
    def notify(cls, *, business, kind, title, message='', payload=None,
               branch=None, recipient=None, audience_role='', url=''):
        """Create one notification row. Safe to call from any service."""
        if business is None:
            return None
        return cls.objects.create(
            business=business, branch=branch, recipient=recipient,
            audience_role=audience_role or '', kind=kind, title=title,
            message=message, payload=payload or {}, url=url[:500],
        )