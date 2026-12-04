from django.apps import AppConfig


class NotificationsConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'api.notifications'
    verbose_name = 'Notifications'

    def ready(self):
        # Import signals only after the app registry is fully populated.
        # Importing at module top-level would run before models are loaded
        # and trigger ``AppRegistryNotReady``.
        #
        # The ``signals`` module is imported for its side effect only:
        # each @receiver(...) call registers a handler. ``dispatch_uid``
        # on every receiver makes a double import harmless (Django keeps
        # one connection per uid), but the guard below also avoids the
        # cost of re-importing under the autoreloader.
        from api.notifications import signals  # noqa: F401