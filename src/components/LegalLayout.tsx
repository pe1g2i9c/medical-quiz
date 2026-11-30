import { Link, Outlet } from 'react-router-dom';
import LegalLinks from './LegalLinks';

/** ログイン不要の法務ページ用レイアウト */
export default function LegalLayout() {
  return (
    <>
      <header className="app-header">
        <h1>Medical Quiz</h1>
        <nav>
          <Link to="/">アプリに戻る</Link>
        </nav>
      </header>
      <main className="container legal">
        <Outlet />
      </main>
      <LegalLinks />
    </>
  );
}
