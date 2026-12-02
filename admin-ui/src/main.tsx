import React from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider, Navigate } from 'react-router';
import './index.css';

import { AdminLoginPage } from './pages/admin/AdminLoginPage';
import { AdminShellLayout } from './pages/admin/AdminShell';
import { AdminOverviewPage } from './pages/admin/AdminOverviewPage';
import { AdminSystemPage } from './pages/admin/AdminSystemPage';
import { AdminJobsPage } from './pages/admin/AdminJobsPage';
import { AdminDownloadsPage } from './pages/admin/AdminDownloadsPage';
import { AdminCookiesPage, AdminCookieEditorPage } from './pages/admin/AdminCookiesPages';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminBtcPage, AdminInvoicesPage } from './pages/admin/AdminBillingPages';
import { AdminInboxPage, AdminNoticesPage } from './pages/admin/AdminCommPages';
import { AdminYtTestPage, AdminAuditPage, AdminSettingsPage } from './pages/admin/AdminToolsPages';

const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/admin" replace /> },
  { path: '/admin/login', Component: AdminLoginPage },
  {
    path: '/admin',
    Component: AdminShellLayout,
    children: [
      { index: true, Component: AdminOverviewPage },
      { path: 'system', Component: AdminSystemPage },
      { path: 'jobs', Component: AdminJobsPage },
      { path: 'downloads', Component: AdminDownloadsPage },
      { path: 'cookies', Component: AdminCookiesPage },
      { path: 'cookies/:platform', Component: AdminCookieEditorPage },
      { path: 'users', Component: AdminUsersPage },
      { path: 'btc', Component: AdminBtcPage },
      { path: 'invoices', Component: AdminInvoicesPage },
      { path: 'inbox', Component: AdminInboxPage },
      { path: 'notices', Component: AdminNoticesPage },
      { path: 'yt-test', Component: AdminYtTestPage },
      { path: 'audit', Component: AdminAuditPage },
      { path: 'settings', Component: AdminSettingsPage },
      { path: '*', Component: AdminOverviewPage },
    ],
  },
]);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>
);
