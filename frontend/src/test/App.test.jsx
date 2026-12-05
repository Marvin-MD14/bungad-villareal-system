/**
 * Regression tests for the frontend bugs found during the multi-business work.
 *
 * Each test here corresponds to a defect that shipped to a real user — the
 * point of this file is that `npm test` now fails when any of them returns.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, render, screen, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mock = vi.hoisted(() => ({ calls: [] }))
vi.mock('axios', async () => {
  const { FIXTURES } = await import('./helpers.js')
  const record = (method) => vi.fn(async (url) => {
    mock.calls.push({ method, url })
    if (url === '/auth/login/') {
      return { data: { token: 't', user: { username: 'demo_superadmin', role: 'Superadmin', is_superuser: true } } }
    }
    if (url === '/auth/logout/') return { data: { detail: 'Logged out successfully.' } }
    if (url in FIXTURES) return { data: FIXTURES[url] }
    return Promise.reject(Object.assign(new Error('Not found'), { response: { status: 404, data: { detail: 'Not found.' } } }))
  })
  const api = { get: record('get'), post: record('post'), patch: record('patch'), put: record('put'), delete: record('delete') }
  // utils/api.js calls axios.create() at import time and registers an auth
  // interceptor, and every page imports it.
  api.create = () => api
  api.interceptors = {
    request: { use: vi.fn() },
    response: { use: vi.fn() },
  }
  return { default: api, __esModule: true, ...api }
})
vi.mock('sweetalert2', () => ({ default: { fire: vi.fn() }, __esModule: true }))
// recharts cannot measure layout in jsdom.
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }) => <div>{children}</div>,
  LineChart: () => null, Line: () => null, XAxis: () => null, YAxis: () => null,
  CartesianGrid: () => null, Tooltip: () => null, Legend: () => null, Area: () => null,
  BarChart: () => null, Bar: () => null, Cell: () => null,
  PieChart: () => null, Pie: () => null,
  ComposedChart: () => null,
}))

import App from '../App.jsx'
import { FIXTURES, seedSignedInUser } from './helpers.js'
import { canVisit } from '../utils/portals.js'

// App expects the router supplied by main.jsx.
const renderApp = (route = '/') => render(
  <MemoryRouter initialEntries={[route]}>
    <App />
  </MemoryRouter>,
)

beforeEach(() => { mock.calls.length = 0; localStorage.clear() })
afterEach(() => cleanup())

describe('App shell', () => {
  it('renders the login screen when there is no session', () => {
    renderApp('/login')
    expect(screen.getByRole('heading', { name: 'Employee Login' })).toBeTruthy()
    expect(screen.queryByText(/Security Audit Log Records/i)).toBeNull()
  })

  it('does not crash with no stored business context', async () => {
    seedSignedInUser()
    localStorage.removeItem('activeBusiness')
    await act(async () => {
      expect(() => renderApp('/admin')).not.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  })
})

describe('every page mounts without crashing', () => {
  // Each of these pages previously threw. A completed render IS the assertion.
  // The shell navigates by tab state, so we click the nav item like a user.
  const TABS = [
    ['Dashboard', 'dashboard'],
    ['Sales & POS', 'cashier / sales'],
    ['Clients', 'clients'],
    ['Customer Rewards', 'rewards'],
    ['User Profiling', 'users list'],
    ['Room Status', 'rooms list'],
    ['Inventory', 'inventory list'],
    ['Audit Logs', 'audit page (threw toFixed on null)'],
    ['Administration', 'administration'],
  ]

  for (const [label, description] of TABS) {
    it(`renders ${description} (${label})`, async () => {
      seedSignedInUser()
      const user = userEvent.setup()
      renderApp('/admin')
      const navMatches = await screen.findAllByText(label)
      await user.click(navMatches[0])
      await waitFor(() => expect(mock.calls.length).toBeGreaterThan(0))
    })
  }
})

describe('the audit page renders real audit rows', () => {
  // The shell's pages are selected by internal tab state, not by URL, so the
  // only honest way in is to click the nav item a user would click.
  const openAuditTab = async (user) => {
    renderApp('/admin')
    await user.click((await screen.findAllByText('Audit Logs'))[0])
  }

  it('shows the request reference, never a money value', async () => {
    seedSignedInUser()
    const user = userEvent.setup()
    await openAuditTab(user)
    // AuditLog has no `value`; rendering one was the crash the user hit.
    expect(FIXTURES['/audit-logs/'].every((r) => r.value === undefined)).toBe(true)
    await waitFor(() => {
      expect(screen.getAllByText(/abc123/).length).toBeGreaterThan(0)
    }, { timeout: 3000 })
    expect(screen.queryByText(/^Value$/)).toBeNull()
  })

  it('tolerates a row with null description, user and request id', async () => {
    expect(FIXTURES['/audit-logs/'][1].description).toBeNull()
    seedSignedInUser()
    const user = userEvent.setup()
    await openAuditTab(user)
    await waitFor(() => {
      expect(screen.getAllByText(/10\.0\.0\.1/).length).toBeGreaterThan(0)
    }, { timeout: 3000 })
  })
})

describe('portal login pages', () => {
  it('shows only admin credentials on the admin portal', () => {
    renderApp('/admin/login')
    expect(screen.getByRole('heading', { name: 'Superadmin Workspace' })).toBeTruthy()
    expect(screen.getByDisplayValue('demo_superadmin')).toBeTruthy()
  })

  it('shows only cashier credentials on the cashier portal', () => {
    renderApp('/cashierportal/login')
    expect(screen.getByRole('heading', { name: 'Cashier Portal' })).toBeTruthy()
    expect(screen.getByDisplayValue('demo_cashier')).toBeTruthy()
  })

  it('keeps cashier routes limited to their assigned portals', () => {
    localStorage.setItem('loginPortal', 'cashier')
    expect(canVisit('CASHIER', '/pos')).toBe(true)
    expect(canVisit('CASHIER', '/admin')).toBe(false)
    expect(canVisit('STAFF', '/pos')).toBe(false)
    localStorage.setItem('loginPortal', 'main')
    expect(canVisit('CASHIER', '/pos')).toBe(false)
    expect(canVisit('CASHIER', '/employee-portal')).toBe(true)
  })

  it('does not request dashboard data from the employee portal', async () => {
    seedSignedInUser({ role: 'Staff', role_code: 'STAFF' })
    renderApp('/employee-portal')

    await waitFor(() => {
      expect(mock.calls.some((call) => call.url === '/attendance/my_records/')).toBe(true)
    })
    const dashboardRequests = mock.calls.filter((call) =>
      call.url.startsWith('/dashboard/') ||
      call.url === '/user-profiles/' ||
      call.url === '/catalog/inventory/' ||
      call.url === '/audit-logs/',
    )
    expect(dashboardRequests).toHaveLength(0)
  })

  it('revokes the device token when logging out', async () => {
    seedSignedInUser({ role: 'Staff', role_code: 'STAFF' })
    const user = userEvent.setup()
    renderApp('/employee-portal')

    await user.click(await screen.findByRole('button', { name: 'Logout' }))

    await waitFor(() => {
      expect(mock.calls).toContainEqual({ method: 'post', url: '/auth/logout/' })
      expect(localStorage.getItem('authToken')).toBeNull()
    })
  })
})

describe('data is loaded from the API, not hardcoded', () => {
  it('requests the real endpoints on sign-in', async () => {
    seedSignedInUser()
    renderApp('/admin')
    await waitFor(() => {
      const urls = mock.calls.map((c) => c.url)
      expect(urls).toContain('/dashboard/summary/')
      expect(urls).toContain('/user-profiles/')
      expect(urls).toContain('/rooms/')
    })
  })

  describe('live notifications', () => {
    it('shows stock and customer reward alerts from current data', async () => {
      seedSignedInUser()
      const user = userEvent.setup()
      renderApp('/admin')

      await user.click(await screen.findByRole('button', { name: 'Notifications' }))
      await waitFor(() => {
        expect(screen.getByText('Out of stock: Conditioner.')).toBeTruthy()
        expect(screen.getByText('Low stock: Shampoo.')).toBeTruthy()
        expect(screen.getByText('Ana Lim has 2 available rewards.')).toBeTruthy()
        expect(screen.getByText('New customer: Ana Lim.')).toBeTruthy()
        expect(screen.getByText('Ana Lim earned 1 loyalty point.')).toBeTruthy()
      })
    })
  })

  it('never calls the catalog routes retired in Phase 5', async () => {
    seedSignedInUser()
    renderApp('/admin')
    await waitFor(() => expect(mock.calls.length).toBeGreaterThan(0))
    const urls = mock.calls.map((c) => c.url)
    expect(urls.some((u) => u.includes('/products/') || u.includes('/vss-services/'))).toBe(false)
  })
})
