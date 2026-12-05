from rest_framework import serializers
from api.notifications.models import Notification


class NotificationSerializer(serializers.ModelSerializer):
    kind_display = serializers.CharField(source='get_kind_display', read_only=True)
    branch_name = serializers.CharField(source='branch.name', read_only=True, default=None)
    business_name = serializers.CharField(source='business.name', read_only=True)

    class Meta:
        model = Notification
        fields = [
            'id', 'kind', 'kind_display', 'title', 'message', 'payload',
            'url', 'branch', 'branch_name', 'business', 'business_name',
            'is_read', 'read_at', 'created_at',
        ]
        read_only_fields = fields