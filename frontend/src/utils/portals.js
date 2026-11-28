// src/utils/portals.js
// Single source of truth for "which login URL belongs to which role" and
// "where does each role land after signing in".

export const normalizeRole = (role) =>
  String(role || '').replace(/[\s_]+/g, '_').toUpperCase();

// ---- Login portals (one URL each) -------------------------------------------
export const PORTALS = {
  main: {
    key: 'main',
    path: '/login',
    aliases: ['/staff/login'],           // staff just uses the main login
    title: 'Welcome Back',
    subtitle: 'Sign in to your account',
    roles: null,                         // any role may sign in here
    accounts: ['admin', 'owner', 'manager', 'cashier', 'staff'],
    defaultAccount: 'cashier',
  },
  cashier: {
    key: 'cashier',
    path: '/cashierportal/login',
    aliases: ['/cashier/login'],
    title: 'Cashier Portal',
    subtitle: 'Sign in to open the Point of Sale',
    roles: ['CASHIER'],
    accounts: ['cashier'],
    defaultAccount: 'cashier',
  },
  employee: {
    key: 'employee',
    path: '/employee-portal/login',
    aliases: [],
    title: 'Employee Portal',
    subtitle: 'Sign in to view your attendance and records',
    roles: ['CASHIER', 'STAFF', 'SUPERVISOR', 'BUSINESS_MANAGER'],
    accounts: ['cashier', 'staff', 'manager'],
    defaultAccount: 'staff',
  },
  admin: {
    key: 'admin',
    path: '/admin/login',
    aliases: ['/manager/login'],
    title: 'Admin Workspace',
    subtitle: 'Sign in to manage business operations',
    roles: ['SUPERADMIN', 'COMPANY_ADMIN', 'ACCOUNTANT', 'BUSINESS_MANAGER', 'SUPERVISOR'],
    accounts: ['admin', 'manager'],
    defaultAccount: 'manager',
  },
  owner: {
    key: 'owner',
    path: '/owner/login',
    aliases: [],
    title: 'Owner Dashboard',
    subtitle: 'Sign in to view company-wide analytics',
    roles: ['OWNER', 'SUPERADMIN'],
    accounts: ['owner', 'admin'],
    defaultAccount: 'owner',
  },
};

const trimSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** Returns the portal whose login URL matches `pathname`, or null. */
export function portalForLoginPath(pathname) {
  const p = trimSlash(String(pathname || '/'));
  return (
    Object.values(PORTALS).find((portal) => portal.path === p || portal.aliases.includes(p)) || null
  );
}

/** Where to send a signed-out visitor who typed a protected URL. */
export function loginPathFor(pathname) {
  const p = trimSlash(String(pathname || '/'));
  if (p === '/pos' || p.startsWith('/pos/')) return PORTALS.cashier.path;
  if (p.startsWith('/employee-portal')) return PORTALS.employee.path;
  if (p === '/admin' || p.startsWith('/admin/')) return PORTALS.admin.path;
  if (p === '/owner' || p.startsWith('/owner/')) return PORTALS.owner.path;
  if (p === '/dashboard' || p.startsWith('/catalog')) return PORTALS.main.path;
  return null; // "/" shows the marketing page; anything else → main login
}

// ---- After login -------------------------------------------------------------
/** Default landing URL per role. */
export function homeForRole(role) {
  switch (normalizeRole(role)) {
    case 'CASHIER': return '/pos';                 // straight to the till, no sidebar
    case 'OWNER': return '/owner';
    case 'STAFF': return '/dashboard';             // staff: automatic, via the main login
    default: return '/admin';                      // SUPERADMIN, managers, accountant…
  }
}

/** The page the person asked for via the login URL they used (if it fits). */
export function landingAfterLogin(role, loginPathname) {
  const portal = portalForLoginPath(loginPathname);
  if (portal?.key === 'employee') return '/employee-portal';
  return homeForRole(role);
}

/** Route guard: may `role` open `pathname`? */
export function canVisit(role, pathname) {
  const r = normalizeRole(role);
  const p = trimSlash(pathname || '/');
  if (p === '/pos' || p.startsWith('/pos/')) return r === 'CASHIER';
  if (p.startsWith('/employee-portal')) {
    return ['CASHIER', 'STAFF', 'SUPERVISOR', 'BUSINESS_MANAGER'].includes(r);
  }
  if (p === '/owner' || p.startsWith('/owner/')) return ['OWNER', 'SUPERADMIN'].includes(r);
  if (p === '/admin' || p.startsWith('/admin/')) return r !== 'OWNER' && r !== 'CASHIER' && r !== 'STAFF';
  // /dashboard and /catalog/* : everyone except the cashier (who lives on /pos)
  return r !== 'CASHIER';
}

export const isPortalLoginPath = (pathname) => portalForLoginPath(pathname) !== null;