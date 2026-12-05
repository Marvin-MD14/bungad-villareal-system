import csv
import datetime
import logging

from django.contrib.auth import authenticate
from django.contrib.auth.models import User
from django.db import transaction as db_transaction
from django.db.models import Avg, Count, Q, Sum
from django.db.models.functions import TruncDate
from django.http import HttpResponse
from django.utils import timezone
from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

from rest_framework import serializers as drf_serializers
from rest_framework import status, viewsets
from rest_framework.decorators import action, api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.response import Response
from rest_framework.throttling import AnonRateThrottle, SimpleRateThrottle

from drf_spectacular.utils import OpenApiParameter, OpenApiResponse, OpenApiTypes, extend_schema

from .models import (
    Attendance, AuditLog, Branch,
    ClientProfile, CustomerFeedback, CustomerReward, DailySales, Expense,
    GiftCertificate, GiftCertificateUse,
    RewardClaim, RoomTable, Transaction, TransactionItem,
    UserProfile,
)
from .catalog.models import BusinessItem, Category, InventoryLevel, Item
from .business.models import Business
from .company.models import Company
from .loyalty.models import LoyaltyTransaction
from .sales.services import checkout as sales_checkout, receive_stock, void_sale
from .access.context import ensure_business_context
from .access.models import (
    DeviceToken,
    UserAccess,
    staff_count_for_branch,
    staff_counts_by_role_for_branch,
)
from .access.scoping import ScopedQuerysetMixin, auto_scope
from .permissions import RoleBasedPermission, get_effective_role, role_allows
from .serializers import (
    AttendanceSerializer, AuditLogSerializer, BranchSerializer,
    ClientProfileSerializer, CompanySerializer, CustomerFeedbackSerializer,
    CustomerRewardSerializer, DailySalesSerializer, ExpenseSerializer,
    GiftCertificateSerializer,
    RewardClaimSerializer, RoomTableSerializer, TransactionSerializer,
    UserProfileSerializer,
)

logger = logging.getLogger(__name__)


# ============================================================
# HELPER FUNCTIONS
# ============================================================
# NOTE: manual branch_scoped_queryset() is gone — scoping is now automatic
# via api.access.scoping.ScopedQuerysetMixin / auto_scope(), driven by the
# UserAccess grant resolved once per request by BusinessMiddleware.

def build_tier_payload(customer):
    """Single source of truth for the customer loyalty payload.

    Used by /clients/{id}/tier_info/, /customer-tier/by-customer/{id}/,
    /customer-detection/detect/ and /notifications/customer_alerts/ so all
    four endpoints always agree on shape and permissions.
    """
    return {
        'customer_id': customer.id,
        'customer_name': customer.full_name,
        'loyalty_tier': customer.loyalty_tier,
        'tier_display': customer.get_loyalty_tier_display(),
        'discount_rate': customer.get_discount_rate(),
        'total_spent': customer.total_spent,
        'loyalty_points': customer.loyalty_points,
        'free_items_available': customer.free_items_available,
        'next_tier_info': customer.get_next_tier_info(),
        'available_rewards': CustomerRewardSerializer(
            customer.rewards.filter(status='AVAILABLE'), many=True
        ).data,
    }


def get_user_branch(user):
    """Best-guess branch for audit rows: the primary grant's ticked branches.

    §4.4 removed ``UserProfile.branch``, so a branch is only known through the
    grants that cover it.  Returns ``None`` for company-wide accounts (their
    audit rows are business-less by design).
    """
    from .access.models import UserAccess

    if user is None or not getattr(user, 'is_authenticated', False):
        return None
    grants = UserAccess.objects.filter(user=user, is_active=True)
    first_branch = (
        grants.filter(branches__isnull=False)
        .values_list('branches__pk', flat=True)
        .first()
    )
    if first_branch:
        return Branch.all_objects.filter(pk=first_branch).first()
    return None


def get_client_ip(request):
    """Extract client IP address from request."""
    x_forwarded_for = request.META.get('HTTP_X_FORWARDED_FOR')
    if x_forwarded_for:
        return x_forwarded_for.split(',')[0].strip()
    return request.META.get('REMOTE_ADDR')


# ============================================================
# AUDIT LOG MIXIN - Auto-log CRUD operations
# ============================================================

class AuditLogMixin:
    """Automatically log CREATE, UPDATE, DELETE actions to AuditLog model."""

    def _log_action(self, action, instance, description=''):
        try:
            request = self.request
            AuditLog.objects.create(
                user=request.user if request.user.is_authenticated else None,
                branch=get_user_branch(request.user),
                business=getattr(request, 'business', None),
                action=action,
                model_name=self.__class__.__name__.replace('ViewSet', ''),
                object_id=str(getattr(instance, 'id', '')),
                description=description or f"{action} on {self.__class__.__name__}",
                ip_address=get_client_ip(request),
                request_id=getattr(request, 'request_id', None),
                user_agent=(request.headers.get('User-Agent') or '')[:255] or None,
            )
        except Exception:  # noqa: BLE001 - auditing must never break the request
            logger.exception('Failed to write audit log for %s on %s', action, instance)

    def perform_create(self, serializer):
        instance = serializer.save()
        self._log_action('CREATE', instance)
        return instance

    def perform_update(self, serializer):
        instance = serializer.save()
        self._log_action('UPDATE', instance)
        return instance

    def perform_destroy(self, instance):
        self._log_action('DELETE', instance)
        instance.delete()


# ============================================================
# AUTHENTICATION
# ============================================================

class LoginThrottle(AnonRateThrottle):
    rate = '10/minute'


class CheckoutThrottle(SimpleRateThrottle):
    """Rate limit sale submissions per user *and* business (§7.3).

    Keying on the active business as well as the user means a cashier who works
    two businesses cannot burn a busy outlet's allowance from a quiet one, and a
    runaway POS tab only locks the till it belongs to.  Rate is configured in
    ``REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']['checkout']``.
    """

    scope = 'checkout'

    def get_cache_key(self, request, view):
        user = getattr(request, 'user', None)
        if user is None or not user.is_authenticated:
            return None  # anonymous traffic is covered by AnonRateThrottle
        ensure_business_context(request)  # token auth resolves the grant late
        business = getattr(request, 'business', None)
        ident = f'{user.pk}:{getattr(business, "pk", "company")}'
        return self.cache_format % {'scope': self.scope, 'ident': ident}


# ============================================================
# OPENAPI SCHEMA HELPERS FOR AUTH ENDPOINTS
# ============================================================

class LoginRequestSerializer(drf_serializers.Serializer):
    username = drf_serializers.CharField(help_text='Login username.')
    password = drf_serializers.CharField(write_only=True, help_text='Login password.')


class AuthUserSerializer(drf_serializers.Serializer):
    id = drf_serializers.IntegerField()
    username = drf_serializers.CharField()
    role = drf_serializers.CharField()
    role_code = drf_serializers.CharField()
    branch = drf_serializers.DictField(allow_null=True)
    services = drf_serializers.ListField(child=drf_serializers.CharField())
    is_staff = drf_serializers.BooleanField()
    is_superuser = drf_serializers.BooleanField()


class BusinessChoiceSerializer(drf_serializers.Serializer):
    id = drf_serializers.IntegerField()
    name = drf_serializers.CharField()
    slug = drf_serializers.CharField()
    type = drf_serializers.CharField(allow_null=True)
    type_name = drf_serializers.CharField(allow_null=True)


class LoginResponseSerializer(drf_serializers.Serializer):
    token = drf_serializers.CharField()
    expires_at = drf_serializers.DateTimeField(help_text='When this device token stops working (§7.9).')
    user = AuthUserSerializer()
    businesses = BusinessChoiceSerializer(many=True)
    primary_business = drf_serializers.DictField(allow_null=True)


class LogoutResponseSerializer(drf_serializers.Serializer):
    detail = drf_serializers.CharField()


_ERROR_RESPONSES = {
    400: OpenApiResponse(description='Missing username or password.'),
    401: OpenApiResponse(description='Invalid credentials.'),
    429: OpenApiResponse(description='Too many login attempts. Try again later.'),
}


@extend_schema(
    request=LoginRequestSerializer,
    responses={
        200: LoginResponseSerializer,
        **_ERROR_RESPONSES,
    },
    auth=[{'TokenAuth': []}],
    summary='Authenticate and obtain an API token',
    description=(
        'Verifies username/password and returns a DRF token plus profile data. '
        'Rate limited to 10 requests per minute.'
    ),
    tags=['Auth'],
)
@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def login_view(request):
    username = request.data.get('username', '').strip()
    password = request.data.get('password', '')

    if not username or not password:
        return Response(
            {'detail': 'Username and password are required.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    user = authenticate(username=username, password=password)
    if user is None or not user.is_active:
        return Response(
            {'detail': 'Invalid username or password.'},
            status=status.HTTP_401_UNAUTHORIZED,
        )

    # §7.9: a per-device, expiring credential — not the stock single-row
    # ``Token`` that every device of the account shares forever.
    token = DeviceToken.issue(
        user,
        device_name=str(request.data.get('device_name', '') or '').strip(),
        user_agent=request.META.get('HTTP_USER_AGENT', ''),
        ip_address=get_client_ip(request),
    )

    try:
        AuditLog.objects.create(
            user=user,
            branch=get_user_branch(user),
            action='LOGIN',
            model_name='User',
            object_id=str(user.id),
            description=f"User {user.username} logged in",
            ip_address=get_client_ip(request),
        )
    except Exception:  # noqa: BLE001 - auditing must never break login
        logger.exception('Failed to write LOGIN audit log for %s', user.username)

    profile = getattr(user, 'profile', None)
    services = list(profile.skills.values_list('name', flat=True)) if profile else []

    # Businesses this account may open (business switcher in the UI).  Both the
    # list and the role shown in the header come from UserAccess (§4.4/§6.3) —
    # the profile no longer decides either.
    grants = UserAccess.objects.filter(user=user, is_active=True).select_related('business')
    company_grant = grants.filter(business__isnull=True).first()
    if user.is_superuser or company_grant is not None:
        businesses_qs = Business.objects.filter(is_active=True)
        primary_grant = grants.filter(is_primary=True).select_related('business').first()
        primary_business = primary_grant.business if primary_grant and primary_grant.business else businesses_qs.first()
    else:
        granted_ids = [g.business_id for g in grants if g.business_id]
        businesses_qs = Business.objects.filter(id__in=granted_ids, is_active=True)
        primary_grant = grants.filter(is_primary=True, business__isnull=False).first()
        primary_business = primary_grant.business if primary_grant else businesses_qs.first()

    # A superuser with no grant still resolves to the platform role, not the
    # company owner — they are different roles.
    role_code = getattr(primary_grant, 'role', None) or (
        'SUPERADMIN' if user.is_superuser else 'STAFF'
    )
    role = role_code.replace('_', ' ').title()
    branch = get_user_branch(user)

    businesses = [
        {
            'id': b.id,
            'name': b.name,
            'slug': b.slug,
            'type': b.business_type.code if b.business_type_id else None,
            'type_name': b.business_type.name if b.business_type_id else None,
        }
        for b in businesses_qs.select_related('business_type')
    ]

    return Response({
        'token': token.key,
        'expires_at': token.expires_at,
        'user': {
            'id': user.id,
            'username': user.username,
            'role': role,
            'role_code': role_code,
            'branch': {'id': branch.id, 'name': branch.name} if branch else None,
            'services': services,
            'is_staff': user.is_staff,
            'is_superuser': user.is_superuser,
        },
        'businesses': businesses,
        'primary_business': (
            {
                'id': primary_business.id,
                'name': primary_business.name,
                'slug': primary_business.slug,
            }
            if primary_business else None
        ),
    })


@extend_schema(
    request=None,
    responses={200: LogoutResponseSerializer},
    auth=[{'TokenAuth': []}],
    summary='Revoke the current API token',
    description='Deletes the caller\'s token and writes a LOGOUT audit entry.',
    tags=['Auth'],
)
@api_view(['POST'])
def logout_view(request):
    """Logout the current user and log the action."""
    try:
        AuditLog.objects.create(
            user=request.user,
            branch=get_user_branch(request.user),
            action='LOGOUT',
            model_name='User',
            object_id=str(request.user.id),
            description=f"User {request.user.username} logged out",
            ip_address=get_client_ip(request),
        )
        # §7.9: revoke *this device's* credential only.  Deleting the account's
        # single stock token used to sign the user out of every other till.
        current = getattr(request, 'auth', None)
        if isinstance(current, DeviceToken):
            current.revoke()
    except Exception:  # noqa: BLE001 - auditing must never break logout
        logger.exception('Failed to complete logout for %s', request.user)
    return Response({'detail': 'Logged out successfully.'})


class RotateTokenResponseSerializer(drf_serializers.Serializer):
    token = drf_serializers.CharField(help_text='The new device token; the presented one is now revoked.')
    expires_at = drf_serializers.DateTimeField()


@extend_schema(
    request=None,
    responses={200: RotateTokenResponseSerializer},
    auth=[{'TokenAuth': []}],
    summary='Rotate this device token',
    description=(
        'Issues a fresh expiring token for the calling device and revokes the one '
        'that was presented. Use this to renew a long shift without re-entering '
        'the password; a compromised key cannot be extended this way, because the '
        'successor is a new random value rather than a reissue of the old one.'
    ),
    tags=['Auth'],
)
@api_view(['POST'])
def rotate_token_view(request):
    """Rotate the caller's device token (§7.9)."""
    current = getattr(request, 'auth', None)
    if not isinstance(current, DeviceToken):
        # Session-authenticated callers have no device token to rotate.
        return Response(
            {'detail': 'No device token to rotate.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    successor = current.rotate()
    try:
        AuditLog.objects.create(
            user=request.user,
            branch=get_user_branch(request.user),
            action='LOGIN',
            model_name='User',
            object_id=str(request.user.id),
            description=f"Device token rotated for {request.user.username}",
            ip_address=get_client_ip(request),
        )
    except Exception:  # noqa: BLE001 - auditing must never break rotation
        logger.exception('Failed to write token-rotation audit log for %s', request.user)
    return Response({'token': successor.key, 'expires_at': successor.expires_at})


class CapabilitiesResponseSerializer(drf_serializers.Serializer):
    role = drf_serializers.CharField(help_text='The caller’s effective role code.')
    capabilities = drf_serializers.ListField(
        child=drf_serializers.CharField(),
        help_text='UI capability names the SPA may show for this role (§6.3).',
    )
    roles = drf_serializers.ListField(
        child=drf_serializers.DictField(),
        help_text='Every assignable role, so the SPA builds its dropdowns from the API.',
    )


@extend_schema(
    request=None,
    responses={200: CapabilitiesResponseSerializer},
    auth=[{'TokenAuth': []}],
    summary='Roles and UI capabilities for the caller',
    description=(
        'Derived from the live ROLE_ACTIONS matrix, so the SPA never keeps its own '
        'copy of the permission policy. Returns the caller’s effective role, the '
        'capability names they may show, and the full role list for pickers.'
    ),
    tags=['Auth'],
)
@api_view(['GET'])
def capabilities_view(request):
    """Expose the role matrix to the SPA instead of duplicating it there."""
    from .permissions import get_effective_role, role_choices, ui_capabilities_for

    role = get_effective_role(request)
    return Response({
        'role': role,
        'capabilities': ui_capabilities_for(role),
        'roles': role_choices(),
    })


@extend_schema(
    request=None,
    responses={200: OpenApiTypes.OBJECT},
    auth=[],
    summary='What each role can see, can do, and where it lands',
    description=(
        'Human-readable guide for every assignable role, derived from the live '
        'ROLE_ACTIONS matrix — the login-screen preview and the in-app "My '
        'access" panel read it so the SPA never restates role policy. '
        'Contains no tenant data, so it is reachable before sign-in.'
    ),
    tags=['Auth'],
)
@api_view(['GET'])
@permission_classes([AllowAny])
def role_guide_view(request):
    """Role capabilities as prose, generated from the same live matrix."""
    from .permissions import all_role_guides

    return Response({'guides': all_role_guides()})


# ============================================================
# USER PROFILE VIEWSET
# ============================================================

class UserProfileViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = UserProfile.objects.select_related('user').prefetch_related('skills', 'user__access_grants__business').all()
    serializer_class = UserProfileSerializer
    permission_classes = [RoleBasedPermission]

    def get_queryset(self):
        from api.access.context import ensure_business_context
        from api.access.models import UserAccess
        ensure_business_context(self.request)
        qs = super().get_queryset()

        # Company-wide roles and superusers see all users; scoped roles see
        # only users whose UserAccess grants belong to the active business.
        if (
            getattr(self.request.user, 'is_superuser', False)
            or getattr(self.request, 'company_wide', False)
        ):
            return qs

        business = getattr(self.request, 'business', None)
        if business is None:
            return qs.none()

        # Filter: only return profiles whose user has a grant for this business
        user_ids_in_biz = UserAccess.objects.filter(
            business=business, is_active=True
        ).values_list('user_id', flat=True)
        return qs.filter(user_id__in=user_ids_in_biz)

    @action(detail=False, methods=['get'])
    def me(self, request):
        """Return the current user's profile."""
        if hasattr(request.user, 'profile'):
            serializer = self.get_serializer(request.user.profile)
            return Response(serializer.data)
        return Response({'detail': 'No profile found.'}, status=status.HTTP_404_NOT_FOUND)


# ============================================================
# BRANCH VIEWSET
# ============================================================

class BranchViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = Branch.objects.filter(is_active=True)
    serializer_class = BranchSerializer
    permission_classes = [RoleBasedPermission]
    branch_lookup = 'pk'  # a Branch row *is* the branch

    @action(detail=True, methods=['get'])
    def staffing(self, request, pk=None):
        """Who works here, by role — from UserAccess grants (§4.4)."""
        branch = self.get_object()
        counts = staff_counts_by_role_for_branch(branch)
        role_counts = {
            role: counts.get(role, 0)
            for role in ('BUSINESS_MANAGER', 'CASHIER', 'STAFF')
        }
        return Response({
            'branch': branch.name,
            'roles': role_counts,
            'missing_roles': [role for role, count in role_counts.items() if count == 0],
            'ready': all(count > 0 for count in role_counts.values()),
        })

    @action(detail=False, methods=['get'], url_path='conformance')
    def conformance(self, request):
        """Staffing-rule violations for every outlet the caller may see.

        One row per unit (branch, or a branch-less business) with the covering
        manager/cashier/staff counts and the rules it fails
        (§ api.access.staffing).  Company-wide callers see the whole platform;
        a Business Manager sees the active business only.
        """
        from api.access.staffing import conformance_payload
        from api.business.models import Business
        if request.user.is_superuser or getattr(request, 'company_wide', False):
            businesses = list(Business.objects.filter(is_active=True))
        else:
            active = getattr(request, 'business', None)
            businesses = [active] if active is not None else []
        return Response(conformance_payload(businesses))

    @action(detail=True, methods=['get'])
    def stats(self, request, pk=None):
        """Return summary stats for a specific branch."""
        branch = self.get_object()
        today = timezone.localdate()
        month_ago = today - timedelta(days=30)

        transactions = Transaction.objects.filter(branch=branch, transaction_type='SALE')
        today_sales = transactions.filter(created_at__date=today).aggregate(total=Sum('total'))['total'] or 0
        month_sales = transactions.filter(created_at__date__gte=month_ago).aggregate(total=Sum('total'))['total'] or 0

        expenses = Expense.objects.filter(branch=branch)
        month_expenses = expenses.filter(expense_date__gte=month_ago).aggregate(total=Sum('amount'))['total'] or 0

        return Response({
            'branch_id': branch.id,
            'branch_name': branch.name,
            'today_sales': today_sales,
            'month_sales': month_sales,
            'month_expenses': month_expenses,
            'net_profit': float(month_sales) - float(month_expenses),
            'total_staff': staff_count_for_branch(branch),
            'total_rooms': RoomTable.objects.filter(branch=branch).count(),
            'occupied_rooms': RoomTable.objects.filter(branch=branch, is_occupied=True).count(),
        })


# ============================================================
# CLIENT PROFILE VIEWSET (with Customer Detection & Rewards)
# ============================================================

class ClientProfileViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = ClientProfile.objects.select_related('business').all()
    serializer_class = ClientProfileSerializer
    permission_classes = [RoleBasedPermission]

    # Clients used to be organization-wide (ClientProfile had no `business`
    # column at all), so a cashier scoped to one outlet could read — and sell to
    # — every other business's customers. Each client now belongs to exactly one
    # business and is scoped like any other tenant data.

    def perform_create(self, serializer):
        instance = serializer.save()
        self._log_action('CREATE', instance, f"Created customer: {instance.full_name}")
        return instance

    @action(detail=False, methods=['get'])
    def search(self, request):
        query = request.query_params.get('q', '')
        clients = self.get_queryset().filter(
            Q(first_name__icontains=query) |
            Q(last_name__icontains=query) |
            Q(phone_number__icontains=query) |
            Q(email__icontains=query)
        )
        serializer = self.get_serializer(clients, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def find_by_phone(self, request):
        """Find customer by phone number for auto-detection."""
        phone = request.query_params.get('phone', '').strip()
        if not phone:
            return Response({'detail': 'Phone number is required.'}, status=400)
        customers = self.get_queryset().filter(phone_number=phone)
        if not customers.exists():
            return Response({'detail': 'Customer not found.'}, status=404)
        if customers.count() == 1:
            serializer = self.get_serializer(customers.first())
            return Response(serializer.data)
        serializer = self.get_serializer(customers, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def transactions(self, request, pk=None):
        client = self.get_object()
        transactions = auto_scope(
            Transaction.objects.filter(customer=client), request
        )
        serializer = TransactionSerializer(transactions, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def feedback(self, request, pk=None):
        client = self.get_object()
        feedback = auto_scope(
            CustomerFeedback.objects.filter(customer=client), request
        )
        serializer = CustomerFeedbackSerializer(feedback, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def rewards(self, request, pk=None):
        """Return all rewards for a customer."""
        client = self.get_object()
        rewards = CustomerReward.objects.filter(customer=client)
        serializer = CustomerRewardSerializer(rewards, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['get'])
    def tier_info(self, request, pk=None):
        """Return full tier info for a customer.

        Shares ``build_tier_payload`` with /customer-tier/by-customer/<id>/ so
        the two routes can never drift apart again.
        """
        return Response(build_tier_payload(self.get_object()))


# ============================================================
# ROOM TABLE VIEWSET
# ============================================================

class RoomTableViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = RoomTable.objects.select_related('branch', 'assigned_staff').all()
    serializer_class = RoomTableSerializer
    permission_classes = [RoleBasedPermission]

    @action(detail=False, methods=['get'])
    def available(self, request):
        rooms = self.get_queryset().filter(is_occupied=False)
        serializer = self.get_serializer(rooms, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def occupied(self, request):
        rooms = self.get_queryset().filter(is_occupied=True)
        serializer = self.get_serializer(rooms, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def check_in(self, request, pk=None):
        room = self.get_object()
        if room.is_occupied:
            return Response({'detail': 'Room is already occupied.'}, status=status.HTTP_400_BAD_REQUEST)

        room.is_occupied = True
        room.start_time = timezone.now()
        room.duration_minutes = request.data.get('duration_minutes', 30)
        room.customer_name = request.data.get('customer_name', '')
        room.service_type = request.data.get('service_type', '')
        room.assigned_staff_id = request.data.get('assigned_staff')
        room.save()

        serializer = self.get_serializer(room)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    def check_out(self, request, pk=None):
        room = self.get_object()
        room.is_occupied = False
        room.start_time = None
        room.duration_minutes = 0
        room.customer_name = ''
        room.service_type = ''
        room.assigned_staff = None
        room.save()

        serializer = self.get_serializer(room)
        return Response(serializer.data)


# ============================================================
# TRANSACTION VIEWSET (with Loyalty & Rewards)
# ============================================================

class TransactionViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = Transaction.objects.select_related('branch', 'customer', 'staff', 'business').prefetch_related('items')
    serializer_class = TransactionSerializer
    permission_classes = [RoleBasedPermission]
    throttle_classes = [CheckoutThrottle]

    def get_throttles(self):
        """Only sale submissions are rate limited (§7.3) — reads stay free."""
        if getattr(self, 'action', None) != 'checkout':
            return []
        return [throttle() for throttle in self.throttle_classes]

    def get_queryset(self):
        """Optional report filters: ?date_from=YYYY-MM-DD&date_to=YYYY-MM-DD&status=PAID.

        Dates are read in the server's local time zone, so "today" matches the
        till's day.  Used by the Daily Settlement / Transaction History reports.
        """
        queryset = super().get_queryset()
        params = self.request.query_params
        for key, lookup in (('date_from', 'created_at__date__gte'), ('date_to', 'created_at__date__lte')):
            raw = params.get(key)
            if raw:
                try:
                    day = datetime.date.fromisoformat(raw)
                except ValueError:
                    raise DRFValidationError({key: 'Use the format YYYY-MM-DD.'})
                queryset = queryset.filter(**{lookup: day})
        wanted = params.get('status')
        if wanted:
            queryset = queryset.filter(status=wanted.upper())
        return queryset

    def create(self, request, *args, **kwargs):
        """Block raw transaction creation: sales must go through checkout.

        POST /transactions/ would bypass stock validation, tier discounts and
        loyalty accrual, so only /transactions/checkout/ may create a sale.
        """
        return Response(
            {'detail': 'Use /transactions/checkout/ to record a sale.'},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def destroy(self, request, *args, **kwargs):
        """Money rows are immutable: reverse them, never delete them.

        ``Transaction``/``TransactionItem`` are the receipt ledger; deleting one
        would also cascade its items and break stock history, so the only
        supported correction is /transactions/{id}/void/.
        """
        return Response(
            {'detail': 'Transactions cannot be deleted. Void the transaction instead.'},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    @staticmethod
    def _branch_allowed_for_request(branch, request):
        """Decide till authority from the access grant (§4.4/§6.3).

        A grant that ticks specific branches pins the till to them; a plain
        business grant covers every branch of that business and no other.  There
        is no profile fallback any more: an account with **no** grant may not
        sell at all (fail closed), which is also what the default scoped
        manager does with its querysets.
        """
        ensure_business_context(request)
        if request.user.is_superuser:
            return True
        access = getattr(request, 'access', None)
        if access is None:
            return False

        business = getattr(request, 'business', None)
        if business is not None and branch.business_id != business.pk:
            return False
        allowed_branch_ids = getattr(request, 'allowed_branch_ids', None) or []
        return not allowed_branch_ids or branch.id in allowed_branch_ids

    @action(detail=False, methods=['post'])
    def checkout(self, request):
        """Record a sale through the unified sales service (atomic + idempotent)."""
        branch_id = request.data.get('branch')
        items = request.data.get('items', [])
        customer_id = request.data.get('customer')
        discount = Decimal(str(request.data.get('discount', '0')))
        amount_paid = Decimal(str(request.data.get('amount_paid', '0')))
        reward_ids = request.data.get('reward_ids', [])
        apply_tier_discount = request.data.get('apply_tier_discount', True)
        customer_name_walkin = request.data.get('customer_name', '')
        payments = request.data.get('payments') or None
        shift_id = request.data.get('shift')

        if not branch_id or not items:
            return Response({'detail': 'A branch and at least one item are required.'}, status=400)
        if discount < 0 or amount_paid < 0:
            return Response({'detail': 'Discount and payment cannot be negative.'}, status=400)

        try:
            # Look the branch up unscoped so a till in a *different* business is
            # seen (and then refused a 403 by the authority check below) rather
            # than vanishing behind the ambient business filter as a 400.
            branch = Branch.all_objects.get(pk=branch_id, is_active=True)
            customer = ClientProfile.objects.get(pk=customer_id) if customer_id else None
        except (Branch.DoesNotExist, ClientProfile.DoesNotExist):
            return Response({'detail': 'The selected branch or customer does not exist.'}, status=400)

        # Walk-in with name - create customer profile for tracking
        if not customer and customer_name_walkin:
            parts = customer_name_walkin.strip().split(' ', 1)
            customer = ClientProfile.objects.create(
                first_name=parts[0],
                last_name=parts[1] if len(parts) > 1 else 'Walk-in',
                loyalty_tier='BRONZE',
            )

        if not self._branch_allowed_for_request(branch, request):
            return Response({'detail': 'You can only transact for your assigned branch.'}, status=403)

        # Optional till session: explicit `shift` must be open and at this
        # branch; otherwise the service auto-attaches the cashier's open one.
        shift_obj = None
        if shift_id:
            from api.payments.models import CashierShift  # local: import order
            shift_obj = CashierShift.objects.filter(pk=shift_id, status='OPEN').first()
            if shift_obj is None:
                return Response({'detail': 'No open shift with that id.'}, status=400)
            if shift_obj.branch_id != branch.pk:
                return Response(
                    {'detail': 'The shift belongs to a different branch.'}, status=400,
                )

        # Normalise line items: legacy keys `product` / `service` and the new
        # `item` key all carry a unified catalog Item id.
        prepared_items = []
        for submitted_item in items:
            item_type = str(submitted_item.get('item_type', '')).upper()
            quantity = int(submitted_item.get('quantity', 0) or 0)
            item_id = (
                submitted_item.get('item')
                or submitted_item.get('item_id')
                or submitted_item.get('product')
                or submitted_item.get('service')
            )
            if quantity < 1 or item_type not in {'PRODUCT', 'SERVICE'} or not item_id:
                return Response(
                    {'detail': 'Each item needs a valid type, id and quantity.'},
                    status=400,
                )
            prepared_items.append({'item': item_id, 'quantity': quantity})

        try:
            transaction_record = sales_checkout(
                branch=branch,
                cashier=request.user,
                items=prepared_items,
                customer=customer,
                amount_paid=amount_paid,
                discount=discount,
                reward_ids=reward_ids,
                apply_tier_discount=apply_tier_discount,
                idempotency_key=(
                    request.headers.get('Idempotency-Key')
                    or request.data.get('idempotency_key')
                    or None
                ),
                notes=str(request.data.get('notes', '')),
                payments=payments,
                shift=shift_obj,
            )
        except DRFValidationError as error:
            detail = error.detail
            if isinstance(detail, list) and detail:
                detail = detail[0]
            return Response({'detail': str(detail)}, status=400)
        except (TypeError, ValueError) as error:
            return Response({'detail': str(error)}, status=400)

        return Response(self.get_serializer(transaction_record).data, status=201)

    @action(detail=True, methods=['post'])
    def void(self, request, pk=None):
        """Void a transaction and restore stock (delegates to the sales service)."""
        transaction = self.get_object()
        reason = request.data.get('reason', '')

        try:
            void_sale(transaction=transaction, staff=request.user, reason=reason)
        except DRFValidationError as error:
            detail = error.detail
            if isinstance(detail, list) and detail:
                detail = detail[0]
            return Response({'detail': str(detail)}, status=400)
        except Exception as error:  # noqa: BLE001 - surface ledger errors to the till
            return Response({'detail': str(error)}, status=400)

        self._log_action(
            'VOID',
            transaction,
            f"Voided {transaction.transaction_number}"
            + (f" - {reason}" if reason else ''),
        )
        return Response(self.get_serializer(transaction).data)

    @action(detail=False, methods=['get'])
    def today(self, request):
        today = timezone.localdate()
        transactions = self.get_queryset().filter(created_at__date=today)
        serializer = self.get_serializer(transactions, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def stats(self, request):
        today = timezone.localdate()
        week_ago = today - timedelta(days=7)
        month_ago = today - timedelta(days=30)

        qs = self.get_queryset().filter(transaction_type='SALE')

        today_sales = qs.filter(created_at__date=today).aggregate(
            total=Sum('total'),
            count=Count('id')
        )
        week_sales = qs.filter(created_at__date__gte=week_ago).aggregate(total=Sum('total'))
        month_sales = qs.filter(created_at__date__gte=month_ago).aggregate(total=Sum('total'))

        return Response({
            'today': {
                'total': today_sales['total'] or 0,
                'count': today_sales['count'] or 0
            },
            'weekly': week_sales['total'] or 0,
            'monthly': month_sales['total'] or 0
        })


# ============================================================
# CUSTOMER REWARD VIEWSET
# ============================================================

class CustomerRewardViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = CustomerReward.objects.select_related('customer', 'transaction').all()
    serializer_class = CustomerRewardSerializer
    permission_classes = [RoleBasedPermission]
    # A reward has no business column; it belongs to whoever owns its customer.
    business_lookup = 'customer__business'

    def get_queryset(self):
        qs = super().get_queryset()
        customer_id = self.request.query_params.get('customer_id')
        status_filter = self.request.query_params.get('status')
        if customer_id:
            qs = qs.filter(customer_id=customer_id)
        if status_filter:
            qs = qs.filter(status=status_filter)
        return qs

    @action(detail=True, methods=['post'])
    def claim(self, request, pk=None):
        """Claim a reward.

        Flipping the status here is the *only* supported way a reward is spent:
        every claim writes a RewardClaim audit row and stamps `claimed_at` /
        `claimed_in_transaction` in the same atomic block, so the loyalty
        history can never show a reward as both available and spent.
        """
        reward = self.get_object()
        if reward.status != 'AVAILABLE':
            return Response(
                {'detail': f'Reward is not available (status: {reward.status}).'},
                status=400,
            )

        transaction_id = request.data.get('transaction_id')
        notes = request.data.get('notes', '')

        # Resolve the transaction first: assigning the raw id to a FK field
        # would silently write the wrong column if the transaction is in
        # another business, and a bad id must fail before any writes happen.
        transaction_obj = None
        if transaction_id:
            transaction_obj = auto_scope(
                Transaction.objects.filter(pk=transaction_id), request
            ).first()
            if transaction_obj is None:
                return Response(
                    {'detail': 'Transaction not found in your scope.'}, status=400,
                )

        try:
            with db_transaction.atomic():
                reward.status = 'CLAIMED'
                reward.claimed_at = timezone.now()
                if transaction_obj is not None:
                    reward.claimed_in_transaction = transaction_obj
                reward.save()

                RewardClaim.objects.create(
                    reward=reward,
                    transaction=transaction_obj,
                    claimed_by=request.user,
                    amount_applied=reward.value,
                    notes=notes,
                )
        except Exception as error:
            return Response({'detail': str(error)}, status=400)

        self._log_action(
            'UPDATE',
            reward,
            f"Claimed reward '{reward.title}' for {reward.customer.full_name}",
        )
        return Response(self.get_serializer(reward).data)

    @action(detail=False, methods=['get'])
    def by_customer(self, request):
        customer_id = request.query_params.get('customer_id')
        if not customer_id:
            return Response({'detail': 'customer_id is required.'}, status=400)
        rewards = self.get_queryset().filter(customer_id=customer_id)
        serializer = self.get_serializer(rewards, many=True)
        return Response(serializer.data)


# ============================================================
# REWARD CLAIM VIEWSET
# ============================================================

class RewardClaimViewSet(ScopedQuerysetMixin, viewsets.ReadOnlyModelViewSet):
    queryset = RewardClaim.objects.all()
    serializer_class = RewardClaimSerializer
    permission_classes = [RoleBasedPermission]
    # The tenant comes from the claim's reward -> customer.
    business_lookup = 'reward__customer__business'


# ============================================================
# CUSTOMER TIER VIEWSET
# ============================================================

class CustomerTierViewSet(viewsets.ViewSet):
    permission_classes = [RoleBasedPermission]

    @extend_schema(
        responses={200: drf_serializers.DictField()},
        parameters=[
            OpenApiParameter(name='customer_id', type=int, location='path', required=True),
        ],
        summary='Loyalty tier for a customer',
        tags=['Customer Detection'],
    )
    @action(detail=False, methods=['get'], url_path='by-customer/(?P<customer_id>[^/.]+)')
    def by_customer(self, request, customer_id=None):
        try:
            customer = ClientProfile.objects.get(pk=customer_id)
        except ClientProfile.DoesNotExist:
            return Response({'detail': 'Customer not found.'}, status=404)

        return Response(build_tier_payload(customer))


# ============================================================
# ATTENDANCE VIEWSET
# ============================================================

# Roles that clock in/out and therefore appear on the "no record yet" list.
CLOCKING_ROLES = ('BUSINESS_MANAGER', 'SUPERVISOR', 'CASHIER', 'STAFF')

# The probe the SPA uses to decide whether to show the Attendance tab.
MANAGE_PROBE = 'Attendance:report'


def _parse_date(value, default):
    try:
        return datetime.datetime.strptime(value, '%Y-%m-%d').date() if value else default
    except ValueError:
        return default


class AttendanceViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = Attendance.objects.select_related('user', 'branch').all()
    serializer_class = AttendanceSerializer
    permission_classes = [RoleBasedPermission]

    LATE_GRACE_MINUTES = 15

    # ------------------------------------------------------------------ #
    # scoping + filters
    # ------------------------------------------------------------------ #
    def _is_manager(self):
        role = get_effective_role(self.request)
        return bool(self.request.user.is_superuser or role_allows(role, MANAGE_PROBE))

    def get_queryset(self):
        qs = super().get_queryset()
        if not self._is_manager():
            # cashier / staff: own rows only, whatever endpoint they call.
            return qs.filter(user=self.request.user)
        return self._apply_filters(qs)

    def _apply_filters(self, qs):
        p = self.request.query_params
        today = timezone.localdate()
        if p.get('date_from') or p.get('date_to'):
            date_from = _parse_date(p.get('date_from'), today)
            date_to = _parse_date(p.get('date_to'), today)
            qs = qs.filter(date__gte=date_from, date__lte=date_to)
        if p.get('branch'):
            qs = qs.filter(branch_id=p['branch'])
        if p.get('user'):
            qs = qs.filter(user_id=p['user'])
        if p.get('status'):
            qs = qs.filter(status=p['status'].upper())
        term = (p.get('search') or '').strip()
        if term:
            qs = qs.filter(
                Q(user__username__icontains=term)
                | Q(user__first_name__icontains=term)
                | Q(user__last_name__icontains=term)
            )
        return qs

    def _range(self):
        p = self.request.query_params
        today = timezone.localdate()
        date_from = _parse_date(p.get('date_from'), today)
        date_to = _parse_date(p.get('date_to'), today)
        if date_to < date_from:
            date_from, date_to = date_to, date_from
        return date_from, date_to

    # ------------------------------------------------------------------ #
    # self service (cashier / staff / everyone who clocks in)
    # ------------------------------------------------------------------ #
    @action(detail=False, methods=['get'])
    def today(self, request):
        records = self.get_queryset().filter(date=timezone.localdate())
        return Response(self.get_serializer(records, many=True).data)

    @action(detail=False, methods=['get'])
    def my_records(self, request):
        records = (
            Attendance.objects.select_related('user', 'branch')
            .filter(user=request.user).order_by('-date')[:30]
        )
        return Response(self.get_serializer(records, many=True).data)

    @action(detail=False, methods=['post'])
    def check_in(self, request):
        now = timezone.now()
        today = timezone.localdate()
        branch = get_user_branch(request.user)
        if not branch:
            return Response({'detail': 'You are not assigned to a branch.'}, status=400)

        status_code = 'PRESENT'
        if branch.opens_at:
            opens = timezone.make_aware(
                datetime.datetime.combine(today, branch.opens_at), timezone.get_current_timezone()
            )
            if now > opens + timedelta(minutes=self.LATE_GRACE_MINUTES):
                status_code = 'LATE'

        attendance, created = Attendance.objects.get_or_create(
            user=request.user, date=today,
            defaults={
                'branch': branch, 'business': branch.business,
                'time_in': now, 'status': status_code,
            },
        )
        if not created:
            if attendance.time_in:
                return Response({'detail': 'Already checked in today.'}, status=400)
            # a manager pre-created the row (e.g. ABSENT) and the person did show up
            attendance.time_in = now
            attendance.status = status_code
            attendance.save()
        return Response(self.get_serializer(attendance).data)

    @action(detail=False, methods=['post'])
    def check_out(self, request):
        attendance = Attendance.objects.filter(
            user=request.user, date=timezone.localdate()
        ).first()
        if attendance is None or not attendance.time_in:
            return Response({'detail': 'No check-in record found.'}, status=400)
        if attendance.time_out:
            return Response({'detail': 'Already checked out today.'}, status=400)
        attendance.time_out = timezone.now()
        attendance.save()
        return Response(self.get_serializer(attendance).data)

    # ------------------------------------------------------------------ #
    # management (owner / superadmin / ...)
    # ------------------------------------------------------------------ #
    def _report_data(self):
        date_from, date_to = self._range()
        qs = self._apply_filters(
            super(AttendanceViewSet, self).get_queryset()  # scoped, not "own only"
        ).filter(date__gte=date_from, date__lte=date_to).order_by('-date', 'user__first_name')
        rows = list(qs[:2000])

        summary = {'records': len(rows), 'present': 0, 'late': 0, 'absent': 0,
                   'half_day': 0, 'hours': 0.0}
        per_staff = {}
        for r in rows:
            key = r.user_id
            s = per_staff.setdefault(key, {
                'user': key,
                'full_name': (f'{r.user.first_name} {r.user.last_name}'.strip() or r.user.username),
                'username': r.user.username,
                'days': 0, 'present': 0, 'late': 0, 'absent': 0, 'half_day': 0, 'hours': 0.0,
            })
            bucket = r.status.lower()
            if bucket in summary:
                summary[bucket] += 1
                s[bucket] += 1
            s['days'] += 1
            hrs = r.hours_worked or 0
            s['hours'] += hrs
            summary['hours'] += hrs

        def finish(d):
            worked = d['present'] + d['late'] + d['half_day']
            d['hours'] = round(d['hours'], 2)
            d['on_time_rate'] = round(100 * d['present'] / worked) if worked else None
            return d

        return rows, finish(summary), [finish(v) for v in per_staff.values()], date_from, date_to

    def _missing_today(self, date_from, date_to, rows):
        """Active clocking staff with no record at all, for a single-day view."""
        from api.access.models import UserAccess
        if date_from != date_to:
            return []
        grants = UserAccess.objects.filter(
            is_active=True, role__in=CLOCKING_ROLES, user__is_active=True,
        )
        business = getattr(self.request, 'business', None)
        if business is not None:
            grants = grants.filter(business=business)
        branch_id = self.request.query_params.get('branch')
        if branch_id:
            grants = grants.filter(Q(branches=branch_id) | Q(branches__isnull=True))
        seen = {r.user_id for r in rows}
        user_ids = set(grants.values_list('user_id', flat=True)) - seen
        roles = dict(grants.values_list('user_id', 'role'))
        return [
            {
                'user': u.id,
                'full_name': (f'{u.first_name} {u.last_name}'.strip() or u.username),
                'username': u.username,
                'role': roles.get(u.id, ''),
            }
            for u in User.objects.filter(id__in=user_ids).order_by('first_name', 'username')
        ]

    @action(detail=False, methods=['get'])
    def report(self, request):
        rows, summary, per_staff, date_from, date_to = self._report_data()
        return Response({
            'date_from': date_from, 'date_to': date_to,
            'summary': summary,
            'per_staff': sorted(per_staff, key=lambda s: s['full_name'].lower()),
            'records': self.get_serializer(rows, many=True).data,
            'no_record': self._missing_today(date_from, date_to, rows),
            'truncated': summary['records'] >= 2000,
        })

    @action(detail=False, methods=['get'])
    def export(self, request):
        rows, _summary, _per, date_from, date_to = self._report_data()
        response = HttpResponse(content_type='text/csv')
        response['Content-Disposition'] = (
            f'attachment; filename="attendance_{date_from}_{date_to}.csv"'
        )
        w = csv.writer(response)
        w.writerow(['Date', 'Staff', 'Username', 'Branch', 'Time in', 'Time out',
                    'Hours', 'Status', 'Notes'])
        for r in rows:
            tin = timezone.localtime(r.time_in).strftime('%H:%M') if r.time_in else ''
            tout = timezone.localtime(r.time_out).strftime('%H:%M') if r.time_out else ''
            w.writerow([
                r.date, f'{r.user.first_name} {r.user.last_name}'.strip() or r.user.username,
                r.user.username, r.branch.name, tin, tout, r.hours_worked, r.status,
                (r.notes or '').replace('\n', ' '),
            ])
        return response


# ============================================================
# CUSTOMER FEEDBACK VIEWSET
# ============================================================

class CustomerFeedbackViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = CustomerFeedback.objects.select_related('customer', 'branch').all()
    serializer_class = CustomerFeedbackSerializer
    permission_classes = [RoleBasedPermission]

    @action(detail=False, methods=['get'])
    def validate_code(self, request):
        """GET /feedback/validate_code/?code=FB-XXXXXX[&customer=<id>]

        Always answers 200 with ``valid`` true/false so the POS can show the
        reason without treating a mistyped code as an error.
        """
        code = (request.query_params.get('code') or '').strip().upper()
        if not code:
            return Response({'valid': False, 'reason': 'Enter a reward code.'})
        feedback = self.get_queryset().filter(reward_code=code).first()
        if feedback is None:
            return Response({'valid': False, 'reason': 'Code not found.'})
        customer_id = request.query_params.get('customer')
        if customer_id and feedback.customer_id and str(feedback.customer_id) != str(customer_id):
            return Response({'valid': False, 'reason': 'This code belongs to another customer.'})
        problem = feedback.reward_problem()
        if problem:
            return Response({'valid': False, 'reason': problem})
        return Response({
            'valid': True,
            'code': feedback.reward_code,
            'percent': str(feedback.reward_percent),
            'customer': feedback.customer_id,
            'customer_name': feedback.customer.full_name if feedback.customer else None,
            'expires_at': feedback.reward_expires_at,
        })

    @action(detail=False, methods=['post'])
    def redeem(self, request):
        """POST /feedback/redeem/ {code, transaction?} - single use.

        The conditional UPDATE is what makes it race-safe: only one request can
        flip ``reward_redeemed_at`` from NULL, so a code can never be used twice.
        """
        code = (request.data.get('code') or '').strip().upper()
        feedback = self.get_queryset().filter(reward_code=code).first() if code else None
        if feedback is None:
            return Response({'redeemed': False, 'detail': 'Code not found.'}, status=status.HTTP_404_NOT_FOUND)
        problem = feedback.reward_problem()
        if problem:
            return Response({'redeemed': False, 'detail': problem}, status=status.HTTP_400_BAD_REQUEST)
        txn = None
        txn_id = request.data.get('transaction')
        if txn_id:
            txn = Transaction.objects.filter(pk=txn_id).first()
        updated = CustomerFeedback.all_objects.filter(
            pk=feedback.pk, reward_redeemed_at__isnull=True,
        ).update(reward_redeemed_at=timezone.now(), reward_redeemed_transaction=txn)
        if not updated:
            return Response({'redeemed': False, 'detail': 'This code was already used.'},
                            status=status.HTTP_400_BAD_REQUEST)
        self._log_action('UPDATE', feedback, f'Redeemed feedback reward {code}')
        return Response({'redeemed': True, 'code': code, 'percent': str(feedback.reward_percent)})

    @action(detail=False, methods=['get'])
    def stats(self, request):
        qs = self.get_queryset()
        avg_rating = qs.aggregate(avg=Avg('rating'))['avg'] or 0
        total = qs.count()
        distribution = {f'{i}_star': qs.filter(rating=i).count() for i in range(1, 6)}
        return Response({
            'average_rating': round(avg_rating, 2),
            'total_feedbacks': total,
            'distribution': distribution,
        })


# ============================================================
# EXPENSE VIEWSET
# ============================================================

class ExpenseViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    queryset = Expense.objects.select_related('branch', 'business', 'recorded_by').all()
    serializer_class = ExpenseSerializer
    permission_classes = [RoleBasedPermission]

    def perform_create(self, serializer):
        instance = serializer.save(recorded_by=self.request.user)
        self._log_action('CREATE', instance, f"Recorded expense: {instance.description} ({instance.amount})")

    @action(detail=False, methods=['get'])
    def summary(self, request):
        qs = self.get_queryset()
        today = timezone.localdate()
        month_ago = today - timedelta(days=30)

        return Response({
            'today': qs.filter(expense_date=today).aggregate(total=Sum('amount'))['total'] or 0,
            'monthly': qs.filter(expense_date__gte=month_ago).aggregate(total=Sum('amount'))['total'] or 0,
            'by_category': list(qs.values('category').annotate(total=Sum('amount'))),
        })


# ============================================================
# DAILY SALES VIEWSET (read-only report of the DailySales ledger)
# ============================================================

class DailySalesViewSet(ScopedQuerysetMixin, viewsets.ReadOnlyModelViewSet):
    """Read-only view of the per-branch daily ledger updated on checkout/void."""

    queryset = DailySales.objects.select_related('branch').all()
    serializer_class = DailySalesSerializer
    permission_classes = [RoleBasedPermission]


# ============================================================
# AUDIT LOG VIEWSET
# ============================================================

class AuditLogViewSet(ScopedQuerysetMixin, viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.select_related('user', 'branch', 'business').all()
    serializer_class = AuditLogSerializer
    permission_classes = [RoleBasedPermission]

    @action(detail=False, methods=['get'])
    def recent(self, request):
        logs = self.get_queryset()[:50]
        serializer = self.get_serializer(logs, many=True)
        return Response(serializer.data)


# ============================================================
# DASHBOARD STATS VIEWSET (Enhanced)
# ============================================================

class DashboardStatsViewSet(viewsets.ViewSet):
    permission_classes = [RoleBasedPermission]

    @extend_schema(
        responses={200: drf_serializers.DictField()},
        summary='Dashboard KPI summary',
        description='Rooms, stock, sales, expenses, ratings and top staff for the caller\'s scope.',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'])
    def summary(self, request):
        today = timezone.localdate()
        month_ago = today - timedelta(days=30)

        rooms = auto_scope(RoomTable.objects.all(), request)
        products = auto_scope(
            Item.objects.filter(item_type='PRODUCT', is_active=True),
            request,
            branch_lookup='inventory_levels__branch_id',
        )
        transactions = auto_scope(Transaction.objects.all(), request)
        expenses = auto_scope(Expense.objects.all(), request)
        feedbacks = auto_scope(CustomerFeedback.objects.all(), request)

        # Stock totals per item within the caller's branch scope — aggregate in DB
        inventory_qs = auto_scope(InventoryLevel.objects.all(), request)
        stock_by_item = dict(
            inventory_qs.values('item_id').annotate(total=Sum('stock_qty')).values_list('item_id', 'total')
        )

        active_rooms = rooms.filter(is_occupied=True).count()
        total_rooms = rooms.count()
        # Low-stock count: join product min_stock vs aggregated qty in DB
        low_stock_count = sum(
            1 for p in products if stock_by_item.get(p.id, 0) <= p.min_stock
        )

        today_sales = transactions.filter(
            created_at__date=today, transaction_type='SALE'
        ).aggregate(total=Sum('total'))['total'] or 0

        month_sales = transactions.filter(
            created_at__date__gte=month_ago, transaction_type='SALE'
        ).aggregate(total=Sum('total'))['total'] or 0

        month_expenses = expenses.filter(
            expense_date__gte=month_ago
        ).aggregate(total=Sum('amount'))['total'] or 0

        avg_rating = feedbacks.aggregate(avg=Avg('rating'))['avg'] or 0

        top_staff = list(
            transactions.filter(
                transaction_type='SALE',
                created_at__date__gte=month_ago,
                staff__isnull=False,
            ).values('staff__username').annotate(
                total_sales=Sum('total'),
                transaction_count=Count('id'),
            ).order_by('-total_sales')[:5]
        )

        # 7-day revenue/expense trend, so the dashboard chart is drawn from the
        # caller's own scoped sales rather than a hardcoded series in the SPA.
        today_local = timezone.localdate()
        week_start = today_local - timedelta(days=6)
        sales_by_day = {
            row['day']: row['total']
            for row in transactions.filter(
                transaction_type='SALE', created_at__date__gte=week_start
            ).annotate(day=TruncDate('created_at')).values('day').annotate(total=Sum('total'))
        }
        expenses_by_day = {
            row['expense_date']: row['total']
            for row in expenses.filter(
                expense_date__gte=week_start
            ).values('expense_date').annotate(total=Sum('amount'))
        }
        revenue_trend = []
        for offset in range(7):
            day = week_start + timedelta(days=offset)
            revenue_trend.append({
                'day': day.isoformat(),
                'label': day.strftime('%a'),
                'sales': float(sales_by_day.get(day, 0) or 0),
                'expenses': float(expenses_by_day.get(day, 0) or 0),
            })

        # Best sellers by revenue, from real line items.
        top_services = [
            {'name': row['item__name'], 'quantity': row['quantity'], 'revenue': float(row['revenue'] or 0)}
            for row in TransactionItem.objects.filter(
                transaction__in=transactions.filter(transaction_type='SALE'),
                item__isnull=False,
            ).values('item__name').annotate(
                quantity=Sum('quantity'), revenue=Sum('total'),
            ).order_by('-quantity')[:5]
        ]

        return Response({
            'active_rooms': active_rooms,
            'total_rooms': total_rooms,
            'available_staff': User.objects.filter(is_active=True).count(),
            'low_stock_count': low_stock_count,
            'today_sales': today_sales,
            'month_sales': month_sales,
            'month_expenses': month_expenses,
            'net_profit': float(month_sales) - float(month_expenses),
            'average_rating': round(avg_rating, 2),
            'total_products': products.count(),
            'total_services': Item.objects.filter(item_type='SERVICE', is_active=True).count(),
            'top_staff': top_staff,
            'revenue_trend': revenue_trend,
            'top_services': top_services,
        })

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Per-branch sales comparison',
        description='Organization-wide sales stats grouped by active branch.',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'])
    def branch_comparison(self, request):
        """Return sales stats per branch.

        Organization-wide only: the role check lives in permissions.py
        (DashboardStats:branch_comparison is denied for BRANCH_ADMIN).
        """
        today = timezone.localdate()
        month_ago = today - timedelta(days=30)

        branches = Branch.objects.filter(is_active=True).order_by('name')

        # Bulk-aggregate today sales per branch (1 query)
        today_agg = dict(
            Transaction.objects.filter(
                transaction_type='SALE', created_at__date=today
            ).values('branch_id').annotate(total=Sum('total')).values_list('branch_id', 'total')
        )
        # Bulk-aggregate month sales per branch (1 query)
        month_agg = dict(
            Transaction.objects.filter(
                transaction_type='SALE', created_at__date__gte=month_ago
            ).values('branch_id').annotate(total=Sum('total')).values_list('branch_id', 'total')
        )
        # Bulk staff counts per branch (1 query)
        from api.access.models import branch_staff_grants, UserAccess
        staff_agg = dict(
            UserAccess.objects.filter(
                branches__isnull=False, is_active=True,
                role__in=['CASHIER', 'STAFF', 'BUSINESS_MANAGER', 'SUPERVISOR']
            ).values('branches_id').annotate(cnt=Count('user_id', distinct=True))
            .values_list('branches_id', 'cnt')
        )
        # Bulk occupied rooms per branch (1 query)
        rooms_agg = dict(
            RoomTable.objects.filter(is_occupied=True).values('branch_id')
            .annotate(cnt=Count('id')).values_list('branch_id', 'cnt')
        )

        results = [
            {
                'branch_id': branch.id,
                'branch_name': branch.name,
                'branch_type': branch.branch_type,
                'today_sales': float(today_agg.get(branch.id) or 0),
                'month_sales': float(month_agg.get(branch.id) or 0),
                'total_staff': staff_agg.get(branch.id, 0),
                'occupied_rooms': rooms_agg.get(branch.id, 0),
            }
            for branch in branches
        ]

        return Response(results)

    # ================================================================
    # NEW DASHBOARD ENDPOINTS — Enhanced chart widgets
    # ================================================================

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Sales by hour of day (last 7 days)',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='sales_by_hour')
    def sales_by_hour(self, request):
        """Hourly sales breakdown — shows peak hours for staffing decisions."""
        from django.db.models.functions import ExtractHour

        week_ago = timezone.localdate() - timedelta(days=7)
        transactions = auto_scope(
            Transaction.objects.filter(
                transaction_type='SALE',
                created_at__date__gte=week_ago,
            ),
            request,
        )
        rows = (
            transactions
            .annotate(hour=ExtractHour('created_at'))
            .values('hour')
            .annotate(total=Sum('total'), count=Count('id'))
            .order_by('hour')
        )
        by_hour = {row['hour']: row for row in rows}
        # Fill all 24 hours so the chart is continuous.
        return Response([
            {
                'hour': h,
                'label': f'{h:02d}:00',
                'sales': float(by_hour.get(h, {}).get('total') or 0),
                'transactions': by_hour.get(h, {}).get('count') or 0,
            }
            for h in range(24)
        ])

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Top selling products (last 30 days)',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='top_products')
    def top_products(self, request):
        """Best-selling PRODUCT-type items by revenue."""
        month_ago = timezone.localdate() - timedelta(days=30)
        transactions = auto_scope(
            Transaction.objects.filter(
                transaction_type='SALE', created_at__date__gte=month_ago,
            ),
            request,
        )
        rows = (
            TransactionItem.objects
            .filter(
                transaction__in=transactions,
                item__isnull=False,
                item__item_type='PRODUCT',
            )
            .values('item__name', 'item__category__name')
            .annotate(quantity=Sum('quantity'), revenue=Sum('total'))
            .order_by('-revenue')[:5]
        )
        return Response([
            {
                'name': row['item__name'],
                'category': row['item__category__name'] or 'Uncategorized',
                'quantity': row['quantity'],
                'revenue': float(row['revenue'] or 0),
            }
            for row in rows
        ])

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Payment method split (last 30 days)',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='payment_split')
    def payment_split(self, request):
        """How customers pay — Cash vs GCash vs Card."""
        from api.payments.models import Payment

        month_ago = timezone.localdate() - timedelta(days=30)
        payments = auto_scope(
            Payment.objects.filter(created_at__date__gte=month_ago),
            request,
        )
        rows = (
            payments
            .values('method__code', 'method__name')
            .annotate(total=Sum('amount'), count=Count('id'))
            .order_by('-total')
        )
        return Response([
            {
                'code': row['method__code'],
                'name': row['method__name'],
                'amount': float(row['total'] or 0),
                'count': row['count'],
            }
            for row in rows
        ])

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Customer tier distribution',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='tier_distribution')
    def tier_distribution(self, request):
        """How many customers per loyalty tier."""
        clients = auto_scope(ClientProfile.objects.all(), request)
        rows = clients.values('loyalty_tier').annotate(count=Count('id'))
        tier_map = {row['loyalty_tier']: row['count'] for row in rows}
        return Response([
            {'tier': tier, 'count': tier_map.get(tier, 0)}
            for tier in ('BRONZE', 'SILVER', 'GOLD', 'PLATINUM')
        ])

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Branch sales comparison (last 30 days)',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='branch_sales')
    def branch_sales(self, request):
        """Compare sales across branches of the active business."""
        month_ago = timezone.localdate() - timedelta(days=30)
        transactions = auto_scope(
            Transaction.objects.filter(
                transaction_type='SALE', created_at__date__gte=month_ago,
            ),
            request,
        )
        rows = (
            transactions
            .values('branch__name', 'branch__id')
            .annotate(total=Sum('total'), count=Count('id'))
            .order_by('-total')
        )
        return Response([
            {
                'branch': row['branch__name'],
                'branch_id': row['branch__id'],
                'sales': float(row['total'] or 0),
                'transactions': row['count'],
            }
            for row in rows
        ])

    @extend_schema(
        responses={200: drf_serializers.DictField()},
        summary='New vs returning customers (last 30 days)',
        tags=['Dashboard'],
    )
    @action(detail=False, methods=['get'], url_path='customer_split')
    def customer_split(self, request):
        """Are we acquiring new customers or relying on regulars?"""
        month_ago = timezone.localdate() - timedelta(days=30)
        transactions = auto_scope(
            Transaction.objects.filter(
                transaction_type='SALE',
                created_at__date__gte=month_ago,
                customer__isnull=False,
            ),
            request,
        )
        customer_ids = list(
            transactions.values_list('customer_id', flat=True).distinct()
        )
        returning = 0
        new = 0
        for cid in customer_ids:
            count = transactions.filter(customer_id=cid).count()
            if count > 1:
                returning += 1
            else:
                new += 1
        return Response({
            'new': new,
            'returning': returning,
            'total': len(customer_ids),
        })


# ============================================================
# BRANCH CATALOG VIEWSET (Para sa POS)
# ============================================================

class BranchCatalogViewSet(viewsets.ViewSet):
    """POS catalog for a branch — one flat list from ``BusinessItem`` (§8.2).

    ``items`` is authoritative: every product/service the branch's business
    sells, each with the per-business price override already applied, grouped
    by the unified catalog's own category.  The three legacy arrays
    (``vss_services`` / ``vreal_products`` / ``bb_products``) are filled in from
    the same rows so tills that still render three tabs keep working while they
    migrate; they carry the payloads the retired shims used to return and are
    deprecated along with ``Branch.branch_type``.
    """
    permission_classes = [RoleBasedPermission]

    @staticmethod
    def _legacy_rows(rows, shape):
        """Reshape flat catalog rows into a retired shim's payload (read-only)."""
        shaped = []
        for row in rows:
            entry = {
                'id': row['id'],
                'category': row['category'],
                'category_display': row['category'],
                'price': row['price'],
                'is_active': row['is_active'],
                'created_at': row['created_at'],
                'updated_at': row['updated_at'],
            }
            if shape == 'service':
                entry['description'] = row['name']
            elif shape == 'vreal':
                entry['product'] = row['name']
                entry['size'] = (row['attributes'] or {}).get('size', '')
            elif shape == 'bb':
                entry['product_name'] = row['name']
            else:
                entry['menu'] = row['name']
            shaped.append(entry)
        return shaped

    @extend_schema(
        responses={200: drf_serializers.DictField()},
        parameters=[
            OpenApiParameter(name='branch_id', type=int, location='path', required=True),
        ],
        summary='POS catalog for a branch',
        description=(
            'Returns the unified catalog the given branch sells, as one flat `items` '
            'list plus the legacy vss/vreal/bb slots built from the same rows.'
        ),
        tags=['Branch Catalog'],
    )
    @action(detail=False, methods=['get'], url_path='by-branch/(?P<branch_id>[^/.]+)')
    def by_branch(self, request, branch_id=None):
        # auto_scope with branch_lookup='pk': a caller may only ask for an outlet
        # their grant actually covers — this closes the cross-business read that
        # the old `Branch.objects.get(pk=...)` allowed.
        branch = auto_scope(
            Branch.objects.filter(is_active=True), request, branch_lookup='pk'
        ).filter(pk=branch_id).first()
        if branch is None:
            return Response({'detail': 'Branch not found.'}, status=404)

        business = branch.business
        entries = BusinessItem.objects.select_related(
            'item', 'item__category'
        ).filter(
            business=business, is_available=True, item__is_active=True
        ).order_by(
            'item__category__sort_order', 'item__category__name', 'sort_order', 'item__name'
        )

        rows = [
            {
                'id': entry.item_id,
                'name': entry.item.name,
                'item_type': entry.item.item_type,
                'category': entry.item.category.name if entry.item.category_id else '',
                'category_id': entry.item.category_id,
                'price': entry.effective_price,
                'selling_price': entry.item.selling_price,
                'is_active': entry.item.is_active,
                'attributes': entry.item.attributes or {},
                'created_at': entry.item.created_at,
                'updated_at': entry.item.updated_at,
            }
            for entry in entries
        ]

        services = [row for row in rows if row['item_type'] == 'SERVICE']
        products = [row for row in rows if row['item_type'] == 'PRODUCT']

        slug = business.slug or ''
        branch_type = branch.branch_type
        if slug == 'vss':
            wants = (True, False, False)
        elif slug == 'vreal':
            wants = (False, True, False)
        elif slug == 'bb':
            wants = (False, False, True)
        elif slug in {'panganan', 'kb', 'autospa'}:
            wants = (False, False, False)
        else:
            wants = {
                'VSS': (True, False, False),
                'VREAL': (False, True, False),
                'BB': (False, False, True),
                'MIXED': (True, True, True),
            }.get(branch_type, (True, False, False))

        return Response({
            'branch_id': branch.id,
            'branch_name': branch.name,
            'branch_type': branch_type,
            'branch_type_display': branch.get_branch_type_display(),
            'business': slug,
            'business_id': business.id,
            'business_name': business.name,
            # Authoritative payload (§8.2): one flat list, per-business prices applied.
            'items': rows,
            'categories': sorted({row['category'] for row in rows}),
            # Deprecated mirrors of the retired shims:
            'vss_services': self._legacy_rows(services, 'service') if wants[0] else [],
            'vreal_products': self._legacy_rows(products, 'vreal') if wants[1] else [],
            'bb_products': self._legacy_rows(products, 'bb') if wants[2] else [],
        })


# ============================================================
# COMPANY VIEWSET (singleton settings, §4.1)
# ============================================================

class CompanyViewSet(viewsets.ModelViewSet):
    """Read/patch the single company row - receipt footer, tax default, branding.

    §4.1 makes this a writable API instead of settings.py on purpose: the owner
    must be able to change the receipt footer and default tax rate **without a
    deploy**.  The row is a singleton, so create/delete are refused and the
    detail lookup always resolves to pk=1.
    """

    serializer_class = CompanySerializer
    permission_classes = [RoleBasedPermission]
    http_method_names = ['get', 'put', 'patch', 'head', 'options']

    def get_queryset(self):
        return Company.objects.all()

    def get_object(self):
        return Company.get_solo()

    def create(self, request, *args, **kwargs):
        return Response(
            {'detail': 'The company record already exists; PATCH it instead.'},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )

    def destroy(self, request, *args, **kwargs):
        return Response(
            {'detail': 'The company record cannot be deleted.'},
            status=status.HTTP_405_METHOD_NOT_ALLOWED,
        )


# ============================================================
# CUSTOMER DETECTION VIEWSET (Auto-detect returning customers)
# ============================================================

class CustomerDetectionViewSet(viewsets.ViewSet):
    permission_classes = [RoleBasedPermission]

    @extend_schema(
        request=drf_serializers.DictField(),
        responses={200: drf_serializers.DictField()},
        summary='Auto-detect returning customer',
        description='Search by phone or name; returns matching customers with tier info and rewards.',
        tags=['Customer Detection'],
    )
    @action(detail=False, methods=['post'])
    def detect(self, request):
        """
        Auto-detect customer by name or phone number.
        Returns customer info + available rewards if found.
        """
        search_term = request.data.get('search', '').strip()
        if not search_term:
            return Response({'detail': 'Search term is required.'}, status=400)

        # Try to find by phone first
        customers = ClientProfile.objects.filter(
            Q(phone_number__icontains=search_term) |
            Q(first_name__icontains=search_term) |
            Q(last_name__icontains=search_term)
        )[:10]

        if not customers.exists():
            return Response({
                'found': False,
                'message': 'New customer - please fill up the form.',
            })

        results = []
        for customer in customers:
            results.append({
                'customer': ClientProfileSerializer(customer).data,
                'tier_info': build_tier_payload(customer),
            })

        return Response({
            'found': True,
            'count': len(results),
            'results': results,
        })


# ============================================================
# NOTIFICATION VIEWSET (Para sa cashier notifications)
# ============================================================

class NotificationViewSet(viewsets.ViewSet):
    permission_classes = [RoleBasedPermission]

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Customer reward alerts for cashiers',
        description='Lists customers with available rewards so cashiers can announce them.',
        tags=['Notifications'],
    )
    @action(detail=False, methods=['get'])
    def customer_alerts(self, request):
        """Get notifications for customers with available rewards.

        Customer and reward data belongs to a business. A business-scoped
        account must never receive another business's customer alerts.
        """
        ensure_business_context(request)
        if (
            not request.user.is_superuser
            and getattr(request, 'access', None) is None
            and not getattr(request, 'company_wide', False)
        ):
            return Response([])

        # Get customers with available rewards
        customers = ClientProfile.objects.filter(rewards__status='AVAILABLE')
        if request.business is not None:
            customers = customers.filter(business=request.business)
        customers_with_rewards = customers.distinct()[:20]

        alerts = []
        for customer in customers_with_rewards:
            rewards = customer.rewards.filter(status='AVAILABLE')
            alert = build_tier_payload(customer)
            alert['reward_count'] = rewards.count()
            alerts.append(alert)

        return Response(alerts)

    @extend_schema(
        responses={200: drf_serializers.ListField(child=drf_serializers.DictField())},
        summary='Recent customer and loyalty activity alerts',
        description='Returns customer creation and loyalty ledger activity from the last 24 hours.',
        tags=['Notifications'],
    )
    @action(detail=False, methods=['get'])
    def activity_alerts(self, request):
        ensure_business_context(request)
        if (
            not request.user.is_superuser
            and getattr(request, 'access', None) is None
            and not getattr(request, 'company_wide', False)
        ):
            return Response([])

        since = timezone.now() - timedelta(hours=24)
        customers = ClientProfile.objects.filter(created_at__gte=since)
        ledger = LoyaltyTransaction.objects.filter(created_at__gte=since)
        if request.business is not None:
            customers = customers.filter(business=request.business)
            ledger = ledger.filter(business=request.business)

        events = [
            {
                'id': f'new-customer-{customer.id}',
                'text': f'New customer: {customer.full_name}.',
                'type': 'info',
                'created_at': customer.created_at,
                '_sort_at': customer.created_at,
            }
            for customer in customers.order_by('-created_at')[:10]
        ]
        verb_by_type = {
            'EARN': 'earned',
            'REDEEM': 'redeemed',
            'ADJUST': 'had a loyalty adjustment of',
            'EXPIRE': 'had points expire:',
        }
        for entry in ledger.select_related('customer').order_by('-created_at')[:10]:
            points = abs(entry.points).normalize()
            points_text = f'{points:f}'
            point_label = 'loyalty point' if points == 1 else 'loyalty points'
            verb = verb_by_type.get(entry.entry_type, 'had a loyalty transaction of')
            points_value = f'{entry.points:+f}' if entry.entry_type == 'ADJUST' else points_text
            events.append({
                'id': f'loyalty-{entry.id}',
                'text': f'{entry.customer.full_name} {verb} {points_value} {point_label}.',
                'type': 'info',
                'created_at': entry.created_at,
                '_sort_at': entry.created_at,
            })

        events.sort(key=lambda event: event['_sort_at'], reverse=True)
        return Response([
            {key: value for key, value in event.items() if key != '_sort_at'}
            for event in events[:20]
        ])


# ============================================================
# GIFT CERTIFICATE VIEWSET
# ============================================================

class GiftCertificateViewSet(ScopedQuerysetMixin, AuditLogMixin, viewsets.ModelViewSet):
    """Issue + track gift certificates by serial. No edit/delete: void instead."""
    queryset = GiftCertificate.objects.select_related('recipient', 'issued_by').prefetch_related(
        'uses__transaction', 'uses__used_by',
    )
    serializer_class = GiftCertificateSerializer
    permission_classes = [RoleBasedPermission]
    http_method_names = ['get', 'post', 'head', 'options']

    def perform_create(self, serializer):
        ensure_business_context(self.request)
        business = getattr(self.request, 'business', None)
        if business is None:
            raise DRFValidationError({'detail': 'Select a business first.'})
        serial = serializer.validated_data.get('serial')
        if serial and GiftCertificate.all_objects.filter(business=business, serial=serial).exists():
            raise DRFValidationError({'serial': 'This serial is already in use.'})
        instance = serializer.save(
            business=business,
            issued_by=self.request.user,
            balance=serializer.validated_data['amount'],
        )
        self._log_action('CREATE', instance, f'Issued gift certificate {instance.serial} ({instance.amount})')

    @action(detail=False, methods=['get'])
    def validate_code(self, request):
        """GET /gift-certificates/validate_code/?serial=GC-XXXX  (always 200)."""
        serial = (request.query_params.get('serial') or '').strip().upper()
        if not serial:
            return Response({'valid': False, 'reason': 'Enter the gift certificate serial.'})
        gc = self.get_queryset().filter(serial=serial).first()
        if gc is None:
            return Response({'valid': False, 'reason': 'Serial not found.'})
        problem = gc.problem()
        if problem:
            return Response({'valid': False, 'reason': problem})
        return Response({
            'valid': True,
            'serial': gc.serial,
            'amount': str(gc.amount),
            'balance': str(gc.balance),
            'recipient_name': gc.recipient.full_name if gc.recipient_id else gc.recipient_name,
            'expires_at': gc.expires_at,
        })

    @action(detail=False, methods=['post'])
    def redeem(self, request):
        """POST {serial, amount, transaction?} - deducts from the balance (partial use allowed)."""
        serial = (request.data.get('serial') or '').strip().upper()
        try:
            amount = Decimal(str(request.data.get('amount')))
        except Exception:  # noqa: BLE001
            return Response({'redeemed': False, 'detail': 'Amount is required.'}, status=400)
        if amount <= 0:
            return Response({'redeemed': False, 'detail': 'Amount must be more than zero.'}, status=400)

        found = self.get_queryset().filter(serial=serial).first() if serial else None
        if found is None:
            return Response({'redeemed': False, 'detail': 'Serial not found.'}, status=404)

        txn = None
        txn_id = request.data.get('transaction')
        if txn_id:
            txn = Transaction.objects.filter(pk=txn_id).first()

        with db_transaction.atomic():
            # Lock the row so two tills cannot spend the same balance twice.
            gc = GiftCertificate.all_objects.select_for_update().get(pk=found.pk)
            problem = gc.problem()
            if problem:
                return Response({'redeemed': False, 'detail': problem}, status=400)
            if amount > gc.balance:
                return Response(
                    {'redeemed': False, 'detail': f'Only {gc.balance} is left on this certificate.'},
                    status=400,
                )
            gc.balance -= amount
            if gc.balance <= 0:
                gc.status = 'REDEEMED'
            gc.save(update_fields=['balance', 'status'])
            GiftCertificateUse.objects.create(
                certificate=gc, transaction=txn, amount=amount, used_by=request.user,
            )
        self._log_action('UPDATE', gc, f'Redeemed {amount} from gift certificate {gc.serial}')
        return Response({'redeemed': True, 'serial': gc.serial, 'balance': str(gc.balance), 'status': gc.status})

    @action(detail=True, methods=['post'])
    def void(self, request, pk=None):
        gc = self.get_object()
        if gc.status != 'ISSUED':
            return Response({'detail': 'Only an active certificate can be voided.'}, status=400)
        gc.status = 'VOID'
        gc.voided_at = timezone.now()
        gc.save(update_fields=['status', 'voided_at'])
        self._log_action('UPDATE', gc, f'Voided gift certificate {gc.serial}')
        return Response(self.get_serializer(gc).data)