import { Link } from 'react-router-dom';

/** 利用規約・プライバシーポリシーへのリンク(ログイン前後どちらでも使える。HashRouter 内で使うこと) */
export default function LegalLinks() {
  return (
    <p className="site-footer">
      <Link to="/terms">利用規約</Link>
      <span aria-hidden="true"> · </span>
      <Link to="/privacy">プライバシーポリシー</Link>
    </p>
  );
}
