import { Outlet } from 'react-router-dom';
import { Authenticator, useAuthenticator } from '@aws-amplify/ui-react';
import LegalLinks from './LegalLinks';

function AuthFooter() {
  const { route } = useAuthenticator((c) => [c.route]);
  return (
    <div className="auth-footer">
      {route === 'signUp' && <p className="muted">アカウントを作成すると、利用規約とプライバシーポリシーに同意したものとします。</p>}
      <LegalLinks />
    </div>
  );
}

const components = { Footer: AuthFooter };

/** ログイン必須の領域。法務ページはこの外側のルートに置く */
export default function AuthGate() {
  return (
    <Authenticator components={components}>
      <Outlet />
    </Authenticator>
  );
}
