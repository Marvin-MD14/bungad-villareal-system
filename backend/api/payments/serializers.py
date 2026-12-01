# backend/api/payments/serializers.py

from rest_framework import serializers

from api.payments.models import CashierShift, Payment, PaymentMethod


class PaymentMethodSerializer(serializers.ModelSerializer):
    # Absolute URL (built from the request) so the SPA on :5173 can load the
    # picture from the API origin. Upload with multipart/form-data; send
    # `clear_qr=true` to remove the picture.
    qr_image = serializers.ImageField(required=False, allow_null=True)
    clear_qr = serializers.BooleanField(write_only=True, required=False, default=False)
    has_qr = serializers.SerializerMethodField(read_only=True)

    class Meta:
        model = PaymentMethod
        fields = [
            'id', 'business', 'code', 'name', 'kind', 'qr_image', 'clear_qr', 'has_qr',
            'account_name', 'account_number', 'instructions', 'sort_order',
            'is_active', 'created_at',
        ]
        read_only_fields = ['business', 'created_at']

    def get_has_qr(self, obj):
        return bool(obj.qr_image)

    def validate_qr_image(self, value):
        if value is not None and value.size > 2 * 1024 * 1024:
            raise serializers.ValidationError('QR image must be 2 MB or smaller.')
        return value

    def validate_code(self, value):
        return value.strip().upper().replace(' ', '_')

    def _apply_clear(self, validated_data):
        if validated_data.pop('clear_qr', False):
            validated_data['qr_image'] = None
        return validated_data

    def update(self, instance, validated_data):
        return super().update(instance, self._apply_clear(validated_data))


class PaymentSerializer(serializers.ModelSerializer):
    method_name = serializers.CharField(source='method.name', read_only=True)
    method_code = serializers.CharField(source='method.code', read_only=True)
    transaction_number = serializers.CharField(
        source='transaction.transaction_number', read_only=True,
    )

    class Meta:
        model = Payment
        fields = [
            'id', 'transaction', 'transaction_number', 'shift', 'method',
            'method_name', 'method_code', 'amount', 'tendered', 'change',
            'reference', 'created_at',
        ]
        read_only_fields = fields


class CashierShiftSerializer(serializers.ModelSerializer):
    branch_name = serializers.CharField(source='branch.name', read_only=True)
    staff_name = serializers.CharField(source='staff.username', read_only=True)

    class Meta:
        model = CashierShift
        fields = [
            'id', 'business', 'branch', 'branch_name', 'staff', 'staff_name',
            'status', 'opening_float', 'opened_at', 'closed_at', 'closing_cash',
            'expected_cash', 'over_short', 'notes',
        ]
        read_only_fields = [
            'business', 'staff', 'status', 'opened_at', 'closed_at',
            'closing_cash', 'expected_cash', 'over_short',
        ]