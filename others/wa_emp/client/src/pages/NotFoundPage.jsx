import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { LogoMark } from '../components/Logo.jsx';

export default function NotFoundPage() {
  return (
    <div className="notfound">
      <LogoMark size={54} />
      <span className="notfound-code">404</span>
      <h1>This chat doesn&apos;t exist.</h1>
      <p>The page you were looking for has been moved, deleted, or never made it out of the outbox.</p>
      <Link to="/" className="btn btn-primary"><ArrowLeft size={16} /> Back to WaEmp</Link>
    </div>
  );
}
