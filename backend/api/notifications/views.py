from django.db.models import Q
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response

from api.access.context import ensure_business_context
from api.notifications.models import Notification
from api.notifications.serializers import NotificationSerializer
from api.permissions import RoleBasedPermission


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    """List the caller's notifications + badge count + mark-read actions."""

    serializer_class = NotificationSerializer
    permission_classes = [RoleBasedPermission]

    def get_queryset(self):
        ensure_business_context(self.request)
        user = self.request.user
        if not user or not user.is_authenticated:
            return Notification.objects.none()

        business = getattr(self.request, 'business', None)
        company_wide = getattr(self.request, 'company_wide', False)

        # Base scope: my business (or everything if company-wide).
        qs = Notification.objects.select_related('business', 'branch')
        if business is not None and not company_wide:
            qs = qs.filter(business=business)

        # Visibility: addressed to me OR to my role OR broadcast (both null).
        grant = getattr(self.request, 'access', None)
        my_role = grant.role if grant else None
        visible = Q(recipient=user) | Q(recipient__isnull=True, audience_role='')
        if my_role:
            visible |= Q(recipient__isnull=True, audience_role=my_role)
        qs = qs.filter(visible)

        # Optional filters used by the UI.
        is_read = self.request.query_params.get('is_read')
        if is_read is not None:
            qs = qs.filter(is_read=is_read.lower() in ('1', 'true', 'yes'))
        kind = self.request.query_params.get('kind')
        if kind:
            qs = qs.filter(kind=kind)
        return qs.distinct()

    @action(detail=False, methods=['get'])
    def unread_count(self, request):
        """Badge number for the bell icon + sidebar."""
        count = self.get_queryset().filter(is_read=False).count()
        return Response({'unread': count})

    @action(detail=True, methods=['post'])
    def mark_read(self, request, pk=None):
        notification = self.get_object()
        notification.mark_read()
        return Response(self.get_serializer(notification).data)

    @action(detail=False, methods=['post'])
    def mark_all_read(self, request):
        updated = self.get_queryset().filter(is_read=False).update(
            is_read=True,
        )
        return Response({'marked': updated})