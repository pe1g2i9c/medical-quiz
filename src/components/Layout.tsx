import { NavLink, Outlet } from 'react-router-dom';
import { useAuthenticator } from '@aws-amplify/ui-react';
import LegalLinks from './LegalLinks';

export default function Layout() {
  const { user, signOut } = useAuthenticator((c) => [c.user]);
  return (
    <>
      <header className="app-header">
        <h1>Medical Quiz</h1>
        <nav>
          <NavLink to="/" end>ホーム</NavLink>
          <NavLink to="/quiz">クイズ</NavLink>
          <NavLink to="/mypage">マイページ</NavLink>
          <NavLink to="/data">データ</NavLink>
        </nav>
        <div className="user-info">
          <span className="muted">{user?.signInDetails?.loginId ?? ''}</span>
          <button type="button" onClick={signOut}>ログアウト</button>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
      <LegalLinks />
    </>
  );
}
