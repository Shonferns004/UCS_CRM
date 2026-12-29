import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth.jsx';
import { ToastProvider } from './components/Toast.jsx';
import { LogoMark } from './components/Logo.jsx';
import LandingPage from './pages/LandingPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import AdminPage from './pages/AdminPage.jsx';
import WorkspacePage from './pages/WorkspacePage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function BootSplash() {
  return (
    <div className="boot-splash">
      <LogoMark size={52} />
      <div className="boot-dots" aria-label="Loading"><span /><span /><span /></div>
    </div>
  );
}

function RequireAuth({ children, adminOnly = false }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <BootSplash />;
  if (!user) {
    const mode = adminOnly ? 'admin' : 'employee';
    return <Navigate to={`/login/${mode}`} replace state={{ from: location.pathname }} />;
  }
  if (adminOnly && user.role !== 'admin') return <Navigate to="/app" replace />;
  return children;
}

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <BootSplash />;
  if (user) return <Navigate to={user.role === 'admin' ? '/admin' : '/app'} replace />;
  return children;
}

const BASENAME = (import.meta.env.BASE_URL || '/wa-emp/').replace(/\/$/, '') || '/';

export default function App() {
  return (
    <BrowserRouter basename={BASENAME}>
      <AuthProvider>
        <ToastProvider>
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login/:mode" element={<GuestOnly><LoginPage /></GuestOnly>} />
            <Route path="/admin/*" element={<RequireAuth adminOnly><AdminPage /></RequireAuth>} />
            <Route path="/app" element={<RequireAuth><WorkspacePage /></RequireAuth>} />
            <Route path="/login" element={<Navigate to="/login/employee" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
